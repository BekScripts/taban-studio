"""The signing keys sign-in tokens are checked against.

Supabase publishes its public signing keys as a JSON Web Key Set. `KeyStore`
fetches the set when first needed, keeps only keys fit to verify a token,
caches them, and decides when to fetch again:

- keys are trusted for `max_age` (10 minutes, as long as Supabase's own edge
  cache), then fetched again before use. After that, if the fetch fails, they
  are not used: the store fails closed;
- a token naming an unknown key id triggers a fetch at once, in case the key
  was rotated, but at most once per `refresh_interval` (30 seconds), so a flood
  of made-up key ids cannot make the API hammer Supabase;
- only one fetch runs at a time, and everyone waiting shares its result;
- after a failed fetch, no new fetch starts for `failure_backoff` (10 seconds).
  Anyone who needs a fetch in that window is refused at once.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal, Protocol

import jwt
import structlog
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey

if TYPE_CHECKING:
    from collections.abc import Callable

    from jwt.algorithms import AllowedPublicKeys

log = structlog.get_logger(__name__)

Algorithm = Literal["ES256", "RS256"]

MIN_RSA_BITS = 2048


class KeySourceError(Exception):
    """A key source could not supply the key set.

    Sources raise this for a failure they expect, such as the network being
    down. Any other exception from a source is a failed fetch too, logged with
    its traceback because it points at a bug.
    """


class KeysUnavailableError(Exception):
    """No key set can be had right now.

    Args:
        reason: Why, for the log: `keys_unreachable`, `no_usable_keys` or
            `backing_off`.
    """

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class JwksSource(Protocol):
    """Where the published key set comes from."""

    async def fetch_jwks(self) -> Mapping[str, object]:
        """Fetch the key set.

        Returns:
            The JSON Web Key Set, a JSON object with a `keys` list.

        Raises:
            KeySourceError: The key set could not be fetched.
        """
        ...


@dataclass(frozen=True)
class SigningKey:
    """A published key fit to verify tokens.

    Attributes:
        kid: The key id tokens name in their header.
        algorithm: The one algorithm this key verifies.
        key: The public key.
    """

    kid: str
    algorithm: Algorithm
    key: AllowedPublicKeys


def usable_keys(document: Mapping[str, object]) -> tuple[dict[str, SigningKey], list[str]]:
    """Keep only the published keys fit to verify a sign-in token.

    PyJWT's own `PyJWKSet` keeps encryption keys, symmetric (`oct`) keys and
    curves the API does not accept, so the set is filtered here. A key is kept
    only if it has a `kid`; is EC on P-256 (ES256) or RSA of at least 2048 bits
    (RS256); has `use` absent or `sig`; has `key_ops` absent or including
    `verify`; and has `alg`, if given, matching its type. `use` is not
    required: Supabase documents its keys as `kid`, `alg`, `kty` and
    `key_ops: ["verify"]`. The first of two keys with the same id is kept.

    Args:
        document: The key set as published.

    Returns:
        The usable keys by id, and one line per key skipped saying why.
    """
    raw_keys = document.get("keys")
    keys: dict[str, SigningKey] = {}
    skipped: list[str] = []
    for index, raw in enumerate(raw_keys if isinstance(raw_keys, list) else []):
        if not isinstance(raw, dict):
            skipped.append(f"keys[{index}]: not an object")
            continue
        found = _signing_key(raw)
        if isinstance(found, str):
            skipped.append(f"keys[{index}]: {found}")
        elif found.kid in keys:
            skipped.append(f"keys[{index}]: repeats key id {found.kid}")
        else:
            keys[found.kid] = found
    return keys, skipped


def _signing_key(raw: dict[str, object]) -> SigningKey | str:
    """Return the key, or why it is not usable."""
    kid = raw.get("kid")
    if not isinstance(kid, str) or not kid:
        return "no key id"
    use = raw.get("use")
    if use is not None and use != "sig":
        return f"use is {use!r}, not sig"
    ops = raw.get("key_ops")
    if ops is not None and (not isinstance(ops, list) or "verify" not in ops):
        return "key_ops does not include verify"
    kty = raw.get("kty")
    algorithm: Algorithm
    if kty == "EC":
        if raw.get("crv") != "P-256":
            return "EC key not on P-256"
        algorithm = "ES256"
    elif kty == "RSA":
        algorithm = "RS256"
    else:
        return f"key type {kty!r} is not accepted"
    alg = raw.get("alg")
    if alg is not None and alg != algorithm:
        return f"alg {alg!r} does not suit a {kty} key"
    try:
        key = jwt.PyJWK(raw, algorithm=algorithm).key
    except (jwt.PyJWKError, jwt.InvalidKeyError, ValueError):
        return "not a readable public key"
    if isinstance(key, RSAPublicKey) and key.key_size < MIN_RSA_BITS:
        return f"RSA key of {key.key_size} bits is too short"
    return SigningKey(kid=kid, algorithm=algorithm, key=key)


class KeyStore:
    """Caches the published signing keys and decides when to fetch them.

    Args:
        source: Where the key set comes from.
        max_age: Seconds a fetched key set is trusted.
        refresh_interval: The least time, in seconds, between a fetch and a
            fetch triggered by an unknown key id.
        failure_backoff: Seconds after a failed fetch before another may start.
        clock: Monotonic time in seconds; tests pass a fake.
    """

    def __init__(
        self,
        source: JwksSource,
        *,
        max_age: float = 600.0,
        refresh_interval: float = 30.0,
        failure_backoff: float = 10.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._source = source
        self._max_age = max_age
        self._refresh_interval = refresh_interval
        self._failure_backoff = failure_backoff
        self._clock = clock
        self._keys: dict[str, SigningKey] = {}
        self._fetched_at: float | None = None
        self._failed_at: float | None = None
        self._inflight: asyncio.Task[None] | None = None

    async def key_for(self, kid: str) -> SigningKey | None:
        """Return the key a token names, fetching the key set if needed.

        Args:
            kid: The key id from the token's header.

        Returns:
            The key, or None if no published key has that id.

        Raises:
            KeysUnavailableError: A fetch was needed and failed, or one failed
                within the last `failure_backoff` seconds.
        """
        now = self._clock()
        if self._fetched_at is not None and now - self._fetched_at < self._max_age:
            key = self._keys.get(kid)
            if key is not None:
                return key
            if now - self._fetched_at < self._refresh_interval:
                return None
        await self._refresh()
        return self._keys.get(kid)

    async def _refresh(self) -> None:
        task = self._inflight
        if task is None:
            if (
                self._failed_at is not None
                and self._clock() - self._failed_at < self._failure_backoff
            ):
                raise KeysUnavailableError("backing_off")
            task = asyncio.ensure_future(self._fetch())
            task.add_done_callback(_mark_retrieved)
            self._inflight = task
        # Shielded, so a caller that gives up does not cancel everyone else's fetch.
        await asyncio.shield(task)

    async def _fetch(self) -> None:
        try:
            try:
                # Typed as object: a buggy source may return anything, and it is checked below.
                document: object = await self._source.fetch_jwks()
            except KeySourceError as error:
                log.error("signing keys unreachable", error=str(error))
                raise KeysUnavailableError("keys_unreachable") from error
            except Exception as error:
                # Not an expected failure, so the traceback is kept; the request
                # still gets 503 and the back-off starts, never a 500 per request.
                log.exception("signing key source failed")
                raise KeysUnavailableError("key_source_failed") from error
            if not isinstance(document, Mapping):
                log.error("signing keys are not a key set", kind=type(document).__name__)
                raise KeysUnavailableError("keys_unreachable")
            keys, skipped = usable_keys(document)
            if skipped:
                log.warning("signing keys skipped", skipped=skipped)
            if not keys:
                log.error("no usable signing keys", skipped=len(skipped))
                raise KeysUnavailableError("no_usable_keys")
        except KeysUnavailableError:
            self._failed_at = self._clock()
            raise
        else:
            self._keys = keys
            self._fetched_at = self._clock()
            self._failed_at = None
            log.info("signing keys fetched", key_ids=sorted(keys))
        finally:
            self._inflight = None


def _mark_retrieved(task: asyncio.Task[None]) -> None:
    # Every waiter sees the failure through the shield; this stops asyncio
    # reporting it as never retrieved when all the waiters gave up first.
    if not task.cancelled():
        task.exception()
