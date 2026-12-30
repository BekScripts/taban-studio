"""Every way a request to a protected route is accepted or refused, through the app.

Each refusal is checked three ways: the status, the `code` the caller sees, and
the finer `reason` written to the log.
"""

import base64
import json
import time
from collections.abc import Callable

import jwt
import pytest
import structlog
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi.testclient import TestClient
from structlog.typing import EventDict

from auth_kit import (
    ADMIN_ID,
    DROP,
    MEMBER_EMAIL,
    MEMBER_ID,
    STRANGER_ID,
    FakeKeySource,
    Issuer,
    auth_app,
    bearer,
)
from taban_studio.app import create_app
from taban_studio.config import Settings

Headers = list[tuple[str, str]]


def get_me(source: FakeKeySource, headers: Headers) -> tuple[dict[str, object], int, EventDict]:
    """Call GET /v1/me; return the body, the status and the refusal logged, if any."""
    with structlog.testing.capture_logs() as logs, TestClient(auth_app(source)) as client:
        response = client.get("/v1/me", headers=headers)
    refusals = [entry for entry in logs if entry["event"] == "request refused"]
    return response.json(), response.status_code, refusals[0] if refusals else {}


def as_headers(token: str) -> Headers:
    return list(bearer(token).items())


def unsigned(header: dict[str, object], payload: dict[str, object]) -> str:
    def part(value: dict[str, object]) -> str:
        return base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()

    return f"{part(header)}.{part(payload)}."


ISSUER = Issuer()
NOW = int(time.time())

# Each case: the request's Authorization headers, then the expected code and reason.
REFUSED: dict[str, tuple[Callable[[], Headers], str, str]] = {
    "no header": (list, "auth.token_missing", "missing_header"),
    "not a bearer scheme": (
        lambda: [("Authorization", f"Token {ISSUER.token()}")],
        "auth.token_invalid",
        "malformed_header",
    ),
    "scheme without a token": (
        lambda: [("Authorization", "Bearer")],
        "auth.token_invalid",
        "malformed_header",
    ),
    "two tokens in one header": (
        lambda: [("Authorization", f"Bearer {ISSUER.token()} {ISSUER.token()}")],
        "auth.token_invalid",
        "malformed_header",
    ),
    "two Authorization headers": (
        lambda: [*as_headers(ISSUER.token()), *as_headers(ISSUER.token())],
        "auth.token_invalid",
        "malformed_header",
    ),
    "header over 8 KiB": (
        lambda: [("Authorization", "Bearer " + "a" * 8 * 1024)],
        "auth.token_invalid",
        "malformed_header",
    ),
    "not a token": (lambda: as_headers("abc"), "auth.token_invalid", "malformed_token"),
    "three segments of nonsense": (
        lambda: as_headers("a.b.c"),
        "auth.token_invalid",
        "malformed_token",
    ),
    "alg none": (
        lambda: as_headers(
            unsigned(
                {"alg": "none", "kid": ISSUER.kid, "typ": "JWT"},
                {"sub": str(MEMBER_ID), "exp": NOW + 600},
            )
        ),
        "auth.token_invalid",
        "alg_not_allowed",
    ),
    "HS256 with a guessed secret": (
        lambda: as_headers(
            ISSUER.token(algorithm="HS256", signing_key=b"a-guessed-shared-secret-of-32-bytes")
        ),
        "auth.token_invalid",
        "alg_not_allowed",
    ),
    "ES384": (
        lambda: as_headers(
            ISSUER.token(algorithm="ES384", signing_key=ec.generate_private_key(ec.SECP384R1()))
        ),
        "auth.token_invalid",
        "alg_not_allowed",
    ),
    "RS256 against the EC key": (
        lambda: as_headers(
            ISSUER.token(
                algorithm="RS256",
                signing_key=rsa.generate_private_key(public_exponent=65537, key_size=2048),
            )
        ),
        "auth.token_invalid",
        "key_alg_mismatch",
    ),
    "typ other than JWT": (
        lambda: as_headers(ISSUER.token(headers={"typ": "at+jwt"})),
        "auth.token_invalid",
        "typ_not_allowed",
    ),
    "no kid": (
        lambda: as_headers(ISSUER.token(headers={"kid": DROP})),
        "auth.token_invalid",
        "missing_kid",
    ),
    "unknown kid": (
        lambda: as_headers(ISSUER.token(headers={"kid": "key-9"})),
        "auth.token_invalid",
        "unknown_kid",
    ),
    "bad signature": (
        lambda: as_headers(ISSUER.token(signing_key=ec.generate_private_key(ec.SECP256R1()))),
        "auth.token_invalid",
        "bad_signature",
    ),
    "expired": (
        lambda: as_headers(ISSUER.token(lifetime=-60)),
        "auth.token_expired",
        "expired",
    ),
    "expired with a bad signature": (
        lambda: as_headers(
            ISSUER.token(lifetime=-60, signing_key=ec.generate_private_key(ec.SECP256R1()))
        ),
        "auth.token_invalid",
        "bad_signature",
    ),
    "not valid before a future nbf": (
        # The time is read when the token is made, not at import: a long run
        # would otherwise reach this case after NOW + 120 is no longer future.
        lambda: as_headers(ISSUER.token(claims={"nbf": int(time.time()) + 120})),
        "auth.token_invalid",
        "not_yet_valid",
    ),
    "issued in the future": (
        lambda: as_headers(ISSUER.token(issued_ago=-120)),
        "auth.token_invalid",
        "not_yet_valid",
    ),
    "wrong issuer": (
        lambda: as_headers(ISSUER.token(claims={"iss": "https://other.supabase.example/auth/v1"})),
        "auth.token_invalid",
        "wrong_issuer",
    ),
    "wrong audience": (
        lambda: as_headers(ISSUER.token(claims={"aud": "anon"})),
        "auth.token_invalid",
        "wrong_audience",
    ),
    "no exp": (
        lambda: as_headers(ISSUER.token(claims={"exp": DROP})),
        "auth.token_invalid",
        "missing_claim",
    ),
    "no sub": (
        lambda: as_headers(ISSUER.token(claims={"sub": DROP})),
        "auth.token_invalid",
        "missing_claim",
    ),
    "sub not a UUID": (
        lambda: as_headers(ISSUER.token(claims={"sub": "user-1"})),
        "auth.token_invalid",
        "bad_claims",
    ),
    "role anon": (
        lambda: as_headers(ISSUER.token(claims={"role": "anon"})),
        "auth.token_invalid",
        "bad_claims",
    ),
    "role service_role": (
        lambda: as_headers(ISSUER.token(claims={"role": "service_role"})),
        "auth.token_invalid",
        "bad_claims",
    ),
    "no email": (
        lambda: as_headers(ISSUER.token(claims={"email": DROP})),
        "auth.token_invalid",
        "bad_claims",
    ),
    "empty email": (
        lambda: as_headers(ISSUER.token(claims={"email": "  "})),
        "auth.token_invalid",
        "bad_claims",
    ),
    "anonymous user": (
        lambda: as_headers(ISSUER.token(claims={"is_anonymous": True})),
        "auth.token_invalid",
        "anonymous_user",
    ),
}


@pytest.mark.unit
@pytest.mark.parametrize("case", sorted(REFUSED))
def test_refuses_with_401_and_the_right_code_and_reason(case: str) -> None:
    make_headers, code, reason = REFUSED[case]
    source = FakeKeySource(ISSUER.key_set())

    body, status, refusal = get_me(source, make_headers())

    assert (status, body["code"], refusal.get("reason")) == (401, code, reason)


@pytest.mark.unit
def test_a_401_challenges_for_a_bearer_token() -> None:
    with TestClient(auth_app(FakeKeySource(ISSUER.key_set()))) as client:
        missing = client.get("/v1/me")
        expired = client.get("/v1/me", headers=bearer(ISSUER.token(lifetime=-60)))

    assert missing.headers["WWW-Authenticate"] == "Bearer"
    assert expired.headers["WWW-Authenticate"] == 'Bearer error="invalid_token"'


@pytest.mark.unit
def test_accepts_a_token_just_past_expiry_within_the_clock_skew_allowance() -> None:
    token = ISSUER.token(issued_ago=610, lifetime=600)

    body, status, _ = get_me(FakeKeySource(ISSUER.key_set()), as_headers(token))

    assert status == 200
    assert body["user_id"] == str(MEMBER_ID)


@pytest.mark.unit
def test_a_bearer_scheme_in_any_case_is_accepted() -> None:
    headers = [("Authorization", f"bEaReR {ISSUER.token()}")]

    _, status, _ = get_me(FakeKeySource(ISSUER.key_set()), headers)

    assert status == 200


@pytest.mark.unit
def test_a_team_member_gets_their_id_email_and_role() -> None:
    body, status, refusal = get_me(FakeKeySource(ISSUER.key_set()), as_headers(ISSUER.token()))

    assert status == 200
    assert body == {"user_id": str(MEMBER_ID), "email": MEMBER_EMAIL, "role": "member"}
    assert refusal == {}


@pytest.mark.unit
def test_an_admin_gets_the_admin_role() -> None:
    token = ISSUER.token(sub=ADMIN_ID)

    body, status, _ = get_me(FakeKeySource(ISSUER.key_set()), as_headers(token))

    assert (status, body["role"]) == (200, "admin")


@pytest.mark.unit
def test_an_rs256_key_verifies_an_rs256_token() -> None:
    issuer = Issuer(kind="rsa")

    _, status, _ = get_me(FakeKeySource(issuer.key_set()), as_headers(issuer.token()))

    assert status == 200


@pytest.mark.unit
def test_a_valid_token_for_someone_not_on_the_team_gets_403() -> None:
    token = ISSUER.token(sub=STRANGER_ID)

    body, status, refusal = get_me(FakeKeySource(ISSUER.key_set()), as_headers(token))

    assert (status, body["code"], refusal["reason"]) == (403, "auth.not_team_member", "not_on_team")


@pytest.mark.unit
def test_keys_in_supabases_documented_shape_verify_a_token() -> None:
    key = ISSUER.jwk()

    _, status, _ = get_me(FakeKeySource({"keys": [key]}), as_headers(ISSUER.token()))

    assert {"kid", "alg", "kty", "key_ops"} <= set(key)
    assert "use" not in key
    assert status == 200


@pytest.mark.unit
def test_unreachable_keys_give_503() -> None:
    source = FakeKeySource(ISSUER.key_set())
    source.failing = True

    body, status, refusal = get_me(source, as_headers(ISSUER.token()))

    assert (status, body["code"], refusal["reason"]) == (
        503,
        "auth.unavailable",
        "keys_unreachable",
    )


@pytest.mark.unit
def test_a_key_set_holding_only_a_symmetric_key_gives_503() -> None:
    oct_key = {"kid": ISSUER.kid, "kty": "oct", "k": "c2VjcmV0", "alg": "HS256"}

    body, status, refusal = get_me(FakeKeySource({"keys": [oct_key]}), as_headers(ISSUER.token()))

    assert (status, body["code"], refusal["reason"]) == (503, "auth.unavailable", "no_usable_keys")


@pytest.mark.unit
def test_an_encryption_key_is_never_used_to_verify() -> None:
    enc_twin = ISSUER.jwk(use="enc", key_ops=DROP)
    other = Issuer(kid="key-2").jwk()

    body, status, refusal = get_me(
        FakeKeySource({"keys": [enc_twin, other]}), as_headers(ISSUER.token())
    )

    assert (status, body["code"], refusal["reason"]) == (401, "auth.token_invalid", "unknown_kid")


@pytest.mark.unit
def test_every_protected_route_refuses_when_auth_is_not_configured() -> None:
    app = create_app(Settings(environment="test"), jwks=FakeKeySource(ISSUER.key_set()))

    with structlog.testing.capture_logs() as logs, TestClient(app) as client:
        response = client.get("/v1/me", headers=bearer(ISSUER.token()))

    refusal = next(entry for entry in logs if entry["event"] == "request refused")
    assert (response.status_code, response.json()["code"]) == (503, "auth.unavailable")
    assert refusal["reason"] == "not_configured"
    assert any(entry["event"].startswith("auth not configured") for entry in logs)


@pytest.mark.unit
def test_health_needs_no_token_even_when_auth_is_not_configured() -> None:
    with TestClient(create_app(Settings(environment="test"))) as client:
        response = client.get("/health")

    assert response.status_code == 200


@pytest.mark.unit
def test_the_team_is_asked_on_every_request() -> None:
    asked: list[object] = []

    class CountingTeam:
        async def role_of(self, user_id: object) -> str:
            asked.append(user_id)
            return "member"

    app = auth_app(FakeKeySource(ISSUER.key_set()), team=CountingTeam())  # type: ignore[arg-type]  # a structural fake
    with TestClient(app) as client:
        for _ in range(3):
            client.get("/v1/me", headers=bearer(ISSUER.token()))

    assert asked == [MEMBER_ID] * 3


@pytest.mark.unit
def test_hs256_is_refused_even_when_the_key_set_publishes_the_secret() -> None:
    secret = b"a-guessed-shared-secret-of-32-bytes"
    oct_key = {
        "kid": "shared",
        "kty": "oct",
        "k": base64.urlsafe_b64encode(secret).rstrip(b"=").decode(),
    }
    token = jwt.encode(
        {"sub": str(MEMBER_ID)}, secret, algorithm="HS256", headers={"kid": "shared"}
    )

    body, status, refusal = get_me(FakeKeySource(ISSUER.key_set(oct_key)), as_headers(token))

    assert (status, body["code"], refusal["reason"]) == (
        401,
        "auth.token_invalid",
        "alg_not_allowed",
    )
