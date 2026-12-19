"""The fake Supabase Auth behaves as the parts of Supabase the team app relies on.

The team app's sign-in tests are only as good as this fake, so its rules are
pinned here: the answers auth-js expects, and Supabase's refresh-token
rotation, including reuse.
"""

from collections.abc import Iterator

import httpx2
import jwt
import pytest
from fake_supabase_auth import (
    PUBLISHABLE_KEY,
    REUSE_INTERVAL,
    USERS,
    FakeAuthServer,
    start_fake_auth,
)

MEMBER = USERS["member"]


@pytest.fixture
def fake() -> Iterator[FakeAuthServer]:
    server = start_fake_auth()
    yield server
    server.shutdown()
    server.server_close()


@pytest.fixture
def client(fake: FakeAuthServer) -> Iterator[httpx2.Client]:
    with httpx2.Client(
        base_url=f"{fake.project_url}/auth/v1", headers={"apikey": PUBLISHABLE_KEY}
    ) as http:
        yield http


def sign_in(client: httpx2.Client, email: str, password: str) -> httpx2.Response:
    return client.post(
        "/token", params={"grant_type": "password"}, json={"email": email, "password": password}
    )


def refresh(client: httpx2.Client, token: str) -> httpx2.Response:
    return client.post(
        "/token", params={"grant_type": "refresh_token"}, json={"refresh_token": token}
    )


@pytest.mark.integration
def test_sign_in_returns_a_session_whose_token_verifies_against_the_published_key(
    fake: FakeAuthServer, client: httpx2.Client
) -> None:
    response = sign_in(client, MEMBER.email, MEMBER.password)
    keys = client.get("/.well-known/jwks.json").json()

    session = response.json()
    key = jwt.PyJWK(keys["keys"][0]).key
    claims = jwt.decode(
        session["access_token"],
        key,
        algorithms=["ES256"],
        audience="authenticated",
        issuer=fake.auth.issuer,
    )
    assert response.status_code == 200
    assert {"refresh_token", "expires_at", "expires_in", "user"} <= set(session)
    assert (claims["sub"], claims["email"], claims["role"]) == (
        str(MEMBER.id),
        MEMBER.email,
        "authenticated",
    )


@pytest.mark.integration
@pytest.mark.parametrize(
    ("email", "password"),
    [(MEMBER.email, "wrong-password"), ("nobody@solise.example", MEMBER.password)],
)
def test_a_wrong_password_and_an_unknown_email_get_the_same_answer(
    client: httpx2.Client, email: str, password: str
) -> None:
    response = sign_in(client, email, password)

    assert response.status_code == 400
    assert response.json()["error_code"] == "invalid_credentials"


@pytest.mark.integration
def test_every_sign_in_attempt_is_counted_whatever_the_answer(
    fake: FakeAuthServer, client: httpx2.Client
) -> None:
    sign_in(client, MEMBER.email, "wrong-password")
    sign_in(client, MEMBER.email, MEMBER.password)

    assert (fake.auth.stats.password_attempts, fake.auth.stats.password_grants) == (2, 1)


@pytest.mark.integration
def test_the_rate_limited_user_always_gets_429(client: httpx2.Client) -> None:
    limited = USERS["limited"]

    response = sign_in(client, limited.email, limited.password)

    assert (response.status_code, response.json()["error_code"]) == (
        429,
        "over_request_rate_limit",
    )


@pytest.mark.integration
def test_a_request_without_the_publishable_key_is_refused(fake: FakeAuthServer) -> None:
    response = httpx2.post(
        f"{fake.project_url}/auth/v1/token?grant_type=password",
        json={"email": MEMBER.email, "password": MEMBER.password},
    )

    assert response.status_code == 401


@pytest.mark.integration
def test_refreshing_rotates_the_token(client: httpx2.Client) -> None:
    first = sign_in(client, MEMBER.email, MEMBER.password).json()["refresh_token"]

    second = refresh(client, first).json()["refresh_token"]

    assert second != first


@pytest.mark.integration
def test_the_parent_of_the_active_token_is_answered_with_the_active_one(
    fake: FakeAuthServer, client: httpx2.Client
) -> None:
    first = sign_in(client, MEMBER.email, MEMBER.password).json()["refresh_token"]
    active = refresh(client, first).json()["refresh_token"]
    fake.auth.advance(REUSE_INTERVAL * 6)

    again = refresh(client, first)

    assert again.status_code == 200
    assert again.json()["refresh_token"] == active


@pytest.mark.integration
def test_an_older_token_inside_the_reuse_interval_is_accepted(client: httpx2.Client) -> None:
    first = sign_in(client, MEMBER.email, MEMBER.password).json()["refresh_token"]
    second = refresh(client, first).json()["refresh_token"]
    active = refresh(client, second).json()["refresh_token"]

    again = refresh(client, first)

    assert again.status_code == 200
    assert again.json()["refresh_token"] == active


@pytest.mark.integration
def test_an_older_token_after_the_reuse_interval_revokes_the_whole_session(
    fake: FakeAuthServer, client: httpx2.Client
) -> None:
    first = sign_in(client, MEMBER.email, MEMBER.password).json()["refresh_token"]
    second = refresh(client, first).json()["refresh_token"]
    active = refresh(client, second).json()["refresh_token"]
    fake.auth.advance(REUSE_INTERVAL + 1)

    reused = refresh(client, first)
    after = refresh(client, active)

    assert (reused.status_code, reused.json()["error_code"]) == (400, "refresh_token_already_used")
    assert (after.status_code, after.json()["error_code"]) == (400, "refresh_token_not_found")
    assert fake.auth.stats.reuse_revocations == 1


@pytest.mark.integration
def test_signing_out_locally_revokes_only_that_session(client: httpx2.Client) -> None:
    here = sign_in(client, MEMBER.email, MEMBER.password).json()
    elsewhere = sign_in(client, MEMBER.email, MEMBER.password).json()

    out = client.post(
        "/logout",
        params={"scope": "local"},
        headers={"Authorization": f"Bearer {here['access_token']}"},
    )

    assert out.status_code == 204
    assert refresh(client, here["refresh_token"]).status_code == 400
    assert refresh(client, elsewhere["refresh_token"]).status_code == 200


@pytest.mark.integration
def test_an_outage_answers_503_but_leaves_the_keys_up_unless_asked(
    fake: FakeAuthServer, client: httpx2.Client
) -> None:
    fake.auth.outage = "error"

    token = sign_in(client, MEMBER.email, MEMBER.password)
    keys = client.get("/.well-known/jwks.json")
    fake.auth.outage_covers_keys = True
    keys_down = client.get("/.well-known/jwks.json")

    assert token.status_code == 503
    assert keys.status_code == 200
    assert keys_down.status_code == 503
