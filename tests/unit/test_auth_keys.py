"""The signing key cache: which published keys it keeps, and when it fetches."""

import asyncio

import httpx2
import pytest
import structlog
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

from auth_kit import DROP, FakeClock, FakeKeySource, Issuer, auth_app, auth_settings, bearer
from solise_digitals.app import create_app
from solise_digitals.auth import AuthError, KeyStore, TokenVerifier
from solise_digitals.auth.keys import KeysUnavailableError, usable_keys

ISSUER = Issuer()
ED25519_X = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"


def store(source: FakeKeySource, clock: FakeClock) -> KeyStore:
    return KeyStore(source, clock=clock)


# --- which published keys are kept ------------------------------------------------


@pytest.mark.unit
@pytest.mark.parametrize(
    ("overrides", "why"),
    [
        ({"kid": DROP}, "no key id"),
        ({"kid": ""}, "no key id"),
        ({"use": "enc"}, "use is 'enc', not sig"),
        ({"key_ops": ["encrypt"]}, "key_ops does not include verify"),
        ({"key_ops": "verify"}, "key_ops does not include verify"),
        ({"alg": "RS256"}, "alg 'RS256' does not suit a EC key"),
        ({"crv": "P-384"}, "EC key not on P-256"),
        ({"x": "not-base64!"}, "not a readable public key"),
    ],
)
def test_skips_a_key_unfit_to_verify(overrides: dict[str, object], why: str) -> None:
    keys, skipped = usable_keys({"keys": [ISSUER.jwk(**overrides)]})

    assert keys == {}
    assert skipped == [f"keys[0]: {why}"]


@pytest.mark.unit
@pytest.mark.parametrize(
    "key",
    [
        {"kid": "s", "kty": "oct", "k": "c2VjcmV0"},
        {"kid": "o", "kty": "OKP", "crv": "Ed25519", "x": ED25519_X},
        {"kid": "n", "kty": None},
    ],
)
def test_never_keeps_a_symmetric_or_unsupported_key_type(key: dict[str, object]) -> None:
    keys, skipped = usable_keys({"keys": [key]})

    assert keys == {}
    assert len(skipped) == 1


@pytest.mark.unit
def test_keeps_a_key_with_use_sig_or_no_use_and_verify_or_no_key_ops() -> None:
    plain = Issuer(kid="a").jwk(key_ops=DROP)
    signing = Issuer(kid="b").jwk(use="sig")

    keys, skipped = usable_keys({"keys": [plain, signing, ISSUER.jwk()]})

    assert sorted(keys) == ["a", "b", ISSUER.kid]
    assert skipped == []


@pytest.mark.unit
def test_skips_an_rsa_key_shorter_than_2048_bits() -> None:
    short = rsa.generate_private_key(public_exponent=65537, key_size=1024)  # noqa: S505 — the weak key is what is refused
    short_public = short.public_key()
    key = {**RSAAlgorithm.to_jwk(short_public, as_dict=True), "kid": "short"}

    keys, skipped = usable_keys({"keys": [key]})

    assert keys == {}
    assert skipped == ["keys[0]: RSA key of 1024 bits is too short"]


@pytest.mark.unit
def test_keeps_the_first_of_two_keys_with_the_same_id() -> None:
    first, second = ISSUER.jwk(), Issuer(kid=ISSUER.kid).jwk()

    keys, skipped = usable_keys({"keys": [first, second, "junk"]})

    assert list(keys) == [ISSUER.kid]
    assert skipped == [f"keys[1]: repeats key id {ISSUER.kid}", "keys[2]: not an object"]


# --- when keys are fetched ----------------------------------------------------------


@pytest.mark.unit
async def test_fetches_on_first_use_and_then_serves_from_the_cache() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)

    first = await keys.key_for(ISSUER.kid)
    clock.advance(599)
    second = await keys.key_for(ISSUER.kid)

    assert first is not None
    assert first == second
    assert source.calls == 1


@pytest.mark.unit
async def test_fetches_again_once_the_keys_are_ten_minutes_old() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)

    clock.advance(600)
    await keys.key_for(ISSUER.kid)

    assert source.calls == 2


@pytest.mark.unit
async def test_old_keys_are_not_used_when_the_fetch_after_ten_minutes_fails() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)

    clock.advance(600)
    source.failing = True

    with pytest.raises(KeysUnavailableError, match="keys_unreachable"):
        await keys.key_for(ISSUER.kid)


@pytest.mark.unit
async def test_an_unknown_kid_is_found_by_a_refresh_after_rotation() -> None:
    rotated = Issuer(kid="key-2")
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)

    clock.advance(30)
    source.document = ISSUER.key_set(rotated.jwk())
    found = await keys.key_for(rotated.kid)

    assert found is not None
    assert source.calls == 2


@pytest.mark.unit
async def test_an_unknown_kid_the_refresh_does_not_find_is_none() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)

    clock.advance(30)
    found = await keys.key_for("key-9")

    assert found is None
    assert source.calls == 2


@pytest.mark.unit
async def test_an_unknown_kid_within_30_seconds_of_a_fetch_does_not_fetch() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)

    clock.advance(29)
    for kid in ("key-7", "key-8", "key-9"):
        assert await keys.key_for(kid) is None

    assert source.calls == 1


@pytest.mark.unit
async def test_a_refresh_for_an_unknown_kid_that_fails_gives_unavailable() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)

    clock.advance(30)
    source.failing = True

    with pytest.raises(KeysUnavailableError, match="keys_unreachable"):
        await keys.key_for("key-2")


@pytest.mark.unit
async def test_known_keys_still_serve_while_a_refresh_backs_off() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    keys = store(source, clock)
    await keys.key_for(ISSUER.kid)
    clock.advance(30)
    source.failing = True
    with pytest.raises(KeysUnavailableError):
        await keys.key_for("key-2")

    assert await keys.key_for(ISSUER.kid) is not None


# --- back-off and shared fetches ------------------------------------------------------


@pytest.mark.unit
async def test_no_new_fetch_starts_for_ten_seconds_after_a_failure() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    source.failing = True
    keys = store(source, clock)
    with pytest.raises(KeysUnavailableError, match="keys_unreachable"):
        await keys.key_for(ISSUER.kid)

    clock.advance(9.9)
    with pytest.raises(KeysUnavailableError, match="backing_off"):
        await keys.key_for(ISSUER.kid)
    calls_during_backoff = source.calls

    clock.advance(0.1)
    source.failing = False
    found = await keys.key_for(ISSUER.kid)

    assert calls_during_backoff == 1
    assert found is not None
    assert source.calls == 2


@pytest.mark.unit
async def test_concurrent_callers_share_one_fetch_and_its_failure() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    source.failing = True
    source.gate = asyncio.Event()
    keys = store(source, clock)

    waiting = [asyncio.ensure_future(keys.key_for(ISSUER.kid)) for _ in range(20)]
    await asyncio.sleep(0)
    source.gate.set()
    results = await asyncio.gather(*waiting, return_exceptions=True)

    assert source.calls == 1
    assert all(isinstance(result, KeysUnavailableError) for result in results)


@pytest.mark.unit
async def test_a_caller_giving_up_does_not_cancel_the_shared_fetch() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    source.gate = asyncio.Event()
    keys = store(source, clock)

    impatient = asyncio.ensure_future(keys.key_for(ISSUER.kid))
    patient = asyncio.ensure_future(keys.key_for(ISSUER.kid))
    await asyncio.sleep(0)
    impatient.cancel()
    source.gate.set()

    assert await patient is not None
    with pytest.raises(asyncio.CancelledError):
        await impatient
    assert source.calls == 1


@pytest.mark.unit
async def test_a_set_with_no_usable_key_counts_as_a_failed_fetch() -> None:
    source, clock = FakeKeySource({"keys": [ISSUER.jwk(use="enc")]}), FakeClock()
    keys = store(source, clock)
    with pytest.raises(KeysUnavailableError, match="no_usable_keys"):
        await keys.key_for(ISSUER.kid)

    with pytest.raises(KeysUnavailableError, match="backing_off"):
        await keys.key_for(ISSUER.kid)

    assert source.calls == 1


@pytest.mark.unit
async def test_twenty_concurrent_requests_during_an_outage_cause_one_fetch() -> None:
    source = FakeKeySource(ISSUER.key_set())
    source.failing = True
    source.gate = asyncio.Event()
    transport = httpx2.ASGITransport(app=auth_app(source))
    async with httpx2.AsyncClient(transport=transport, base_url="http://api.test") as client:
        requests = [
            asyncio.ensure_future(client.get("/v1/me", headers=bearer(ISSUER.token())))
            for _ in range(20)
        ]
        while source.calls == 0:
            await asyncio.sleep(0.001)
        await asyncio.sleep(0.01)
        source.gate.set()
        responses = await asyncio.gather(*requests)

    assert source.calls == 1
    assert {response.status_code for response in responses} == {503}


@pytest.mark.unit
async def test_the_verifier_reports_back_off_as_unavailable() -> None:
    source, clock = FakeKeySource(ISSUER.key_set()), FakeClock()
    source.failing = True
    verifier = TokenVerifier(store(source, clock), issuer="i", audience="a")
    for _ in range(2):
        with pytest.raises(AuthError, match="unavailable right now") as caught:
            await verifier.verify(ISSUER.token())

    assert caught.value.reason == "backing_off"
    assert source.calls == 1


class BrokenSource:
    """A source with a bug: it raises something other than KeySourceError."""

    def __init__(self) -> None:
        self.calls = 0

    async def fetch_jwks(self) -> dict[str, object]:
        self.calls += 1
        raise RuntimeError("bug in the key source")


@pytest.mark.unit
async def test_an_unexpected_error_from_the_source_is_a_failed_fetch() -> None:
    source, clock = BrokenSource(), FakeClock()
    keys = KeyStore(source, clock=clock)

    with structlog.testing.capture_logs() as logs:
        with pytest.raises(KeysUnavailableError, match="key_source_failed"):
            await keys.key_for(ISSUER.kid)
        with pytest.raises(KeysUnavailableError, match="backing_off"):
            await keys.key_for(ISSUER.kid)

    failure = next(entry for entry in logs if entry["event"] == "signing key source failed")
    assert failure["exc_info"] is True
    assert source.calls == 1


@pytest.mark.unit
def test_requests_get_503_not_500_when_the_source_has_a_bug() -> None:
    source = BrokenSource()
    app = create_app(auth_settings(), jwks=source)

    with TestClient(app) as client:
        statuses = [
            client.get("/v1/me", headers=bearer(ISSUER.token())).status_code for _ in range(5)
        ]

    assert statuses == [503] * 5
    assert source.calls == 1


@pytest.mark.unit
async def test_a_source_answer_that_is_not_a_mapping_is_a_failed_fetch() -> None:
    source, clock = FakeKeySource(), FakeClock()
    source.document = [ISSUER.jwk()]  # type: ignore[assignment]  # a wrong shape on purpose
    keys = KeyStore(source, clock=clock)

    with pytest.raises(KeysUnavailableError, match="keys_unreachable"):
        await keys.key_for(ISSUER.kid)
