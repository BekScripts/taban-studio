"""Checking a Supabase sign-in token.

`TokenVerifier.verify` runs the checks in order and stops at the first that
fails. Each failure names a reason for the log; the caller sees only the
coarse code (see `auth.errors`). ADR 0018 records the design.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Annotated, Literal
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

import jwt
from pydantic import BaseModel, ConfigDict, StringConstraints, ValidationError

from solise_digitals.auth.errors import token_expired, token_invalid, unavailable
from solise_digitals.auth.keys import KeysUnavailableError

if TYPE_CHECKING:
    from jwt.algorithms import AllowedPublicKeys

    from solise_digitals.auth.keys import KeyStore

ALLOWED_ALGORITHMS = frozenset({"ES256", "RS256"})
"""The only signing algorithms accepted. Never `none`, never a shared-secret HMAC."""

LEEWAY_SECONDS = 30
"""Clock skew allowed when checking `exp`, `nbf` and `iat`."""

REQUIRED_CLAIMS = ("exp", "iat", "sub", "iss", "aud")


class Claims(BaseModel):
    """What the API reads from a verified Supabase access token.

    Attributes:
        sub: The Supabase user id.
        email: The address the user signs in with.
        role: Supabase's database role for the token. Only `authenticated`, a
            signed-in user, is accepted; `anon` and `service_role` are refused.
        is_anonymous: Whether Supabase made this user without any sign-in
            details. Anonymous users are refused.
    """

    model_config = ConfigDict(frozen=True, extra="ignore")

    sub: UUID
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    role: Literal["authenticated"]
    is_anonymous: bool = False


class TokenVerifier:
    """Checks a sign-in token against the published keys and the expected claims.

    Args:
        keys: The published signing keys.
        issuer: The `iss` every token must carry.
        audience: The `aud` every token must carry.
        leeway: Seconds of clock skew allowed.
    """

    def __init__(
        self, keys: KeyStore, *, issuer: str, audience: str, leeway: int = LEEWAY_SECONDS
    ) -> None:
        self._keys = keys
        self._issuer = issuer
        self._audience = audience
        self._leeway = leeway

    async def verify(self, token: str) -> Claims:
        """Check the token and return its claims.

        Args:
            token: The bearer token, unchecked.

        Returns:
            The token's claims, once every check has passed.

        Raises:
            AuthError: `auth.token_invalid` for a malformed or forged token, or
                one not meant for this API; `auth.token_expired` for a genuine
                token past its expiry; `auth.unavailable` when the signing keys
                cannot be had.
        """
        try:
            header = jwt.get_unverified_header(token)
        except jwt.InvalidTokenError:
            raise token_invalid("malformed_token") from None
        alg = header.get("alg")
        if not isinstance(alg, str) or alg not in ALLOWED_ALGORITHMS:
            raise token_invalid("alg_not_allowed")
        typ = header.get("typ")
        if typ is not None and (not isinstance(typ, str) or typ.upper() != "JWT"):
            raise token_invalid("typ_not_allowed")
        kid = header.get("kid")
        if not isinstance(kid, str) or not kid:
            raise token_invalid("missing_kid")

        try:
            key = await self._keys.key_for(kid)
        except KeysUnavailableError as error:
            raise unavailable(error.reason) from None
        if key is None:
            raise token_invalid("unknown_kid")
        # PyJWT raises a bare TypeError for a key of the wrong type, so the key
        # and the header must agree before decoding.
        if key.algorithm != alg:
            raise token_invalid("key_alg_mismatch")

        payload = self._decode(token, key.key, key.algorithm)
        try:
            claims = Claims.model_validate(payload)
        except ValidationError:
            raise token_invalid("bad_claims") from None
        if claims.is_anonymous:
            raise token_invalid("anonymous_user")
        return claims

    def _decode(self, token: str, key: AllowedPublicKeys, alg: str) -> object:
        # PyJWT checks the signature before any claim, so a forged token that has
        # also expired is reported as invalid, never as expired.
        try:
            return jwt.decode(
                token,
                key,
                algorithms=[alg],
                issuer=self._issuer,
                audience=self._audience,
                leeway=self._leeway,
                options={"require": list(REQUIRED_CLAIMS)},
            )
        except jwt.InvalidSignatureError:
            raise token_invalid("bad_signature") from None
        except jwt.ExpiredSignatureError:
            raise token_expired() from None
        except jwt.ImmatureSignatureError:
            raise token_invalid("not_yet_valid") from None
        except jwt.InvalidIssuerError:
            raise token_invalid("wrong_issuer") from None
        except jwt.InvalidAudienceError:
            raise token_invalid("wrong_audience") from None
        except jwt.MissingRequiredClaimError:
            raise token_invalid("missing_claim") from None
        except jwt.InvalidTokenError:
            raise token_invalid("bad_claims") from None
