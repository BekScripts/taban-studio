"""Test helpers for sign-in: keys, tokens and a fake key source, all made in-process.

Nothing here talks to Supabase. `Issuer` plays Supabase: it holds a private
key, publishes the public half in Supabase's documented shape, and signs
tokens like Supabase's. Import with `from auth_kit import ...`.
"""

from __future__ import annotations

import json
import time
from typing import TYPE_CHECKING, Literal
from uuid import UUID

import jwt
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm

from taban_studio.app import create_app
from taban_studio.auth import KeySourceError
from taban_studio.config import Settings

if TYPE_CHECKING:
    import asyncio
    from collections.abc import Mapping

    from fastapi import FastAPI

    from taban_domain import TeamDirectory, TeamRole

PROJECT_URL = "https://test-ref.supabase.example"
ISSUER = f"{PROJECT_URL}/auth/v1"
AUDIENCE = "authenticated"

MEMBER_ID = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")
ADMIN_ID = UUID("0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a")
STRANGER_ID = UUID("11111111-2222-4333-8444-555555555555")
MEMBER_EMAIL = "member@taban.example"

DROP = object()
"""Pass as a claim or header value to leave it out of the token."""


class Issuer:
    """Plays Supabase: one signing key, its published form, and tokens signed with it.

    Args:
        kid: The key id.
        kind: `ec` for an ES256 key on P-256 (Supabase's default), `rsa` for RS256.
    """

    def __init__(self, kid: str = "key-1", kind: Literal["ec", "rsa"] = "ec") -> None:
        self.kid = kid
        self.kind = kind
        self.private_key: ec.EllipticCurvePrivateKey | rsa.RSAPrivateKey = (
            ec.generate_private_key(ec.SECP256R1())
            if kind == "ec"
            else rsa.generate_private_key(public_exponent=65537, key_size=2048)
        )
        self.algorithm = "ES256" if kind == "ec" else "RS256"

    def jwk(self, **overrides: object) -> dict[str, object]:
        """Return the public key as Supabase documents it: kid, alg, kty, key_ops.

        Args:
            **overrides: Members to change; `DROP` removes one.

        Returns:
            One JSON Web Key.
        """
        public = self.private_key.public_key()
        text = (
            ECAlgorithm.to_jwk(public)
            if isinstance(public, ec.EllipticCurvePublicKey)
            else RSAAlgorithm.to_jwk(public)
        )
        key: dict[str, object] = json.loads(text)
        key.update(kid=self.kid, alg=self.algorithm, key_ops=["verify"])
        return _apply(key, overrides)

    def key_set(self, *extra: Mapping[str, object]) -> dict[str, object]:
        """Return a key set holding this issuer's key and any others given."""
        return {"keys": [self.jwk(), *extra]}

    def token(
        self,
        *,
        sub: UUID = MEMBER_ID,
        lifetime: int = 600,
        issued_ago: int = 0,
        claims: Mapping[str, object] | None = None,
        headers: Mapping[str, object] | None = None,
        algorithm: str | None = None,
        signing_key: object = None,
    ) -> str:
        """Sign a token like a Supabase access token for a signed-in user.

        Args:
            sub: The user id.
            lifetime: Seconds from issue to expiry; negative for an expired token.
            issued_ago: Seconds before now the token was issued.
            claims: Claims to change; `DROP` removes one.
            headers: Header members to change; `DROP` removes one.
            algorithm: The algorithm to sign with; this issuer's by default.
            signing_key: The key to sign with; this issuer's by default.

        Returns:
            The encoded token.
        """
        now = int(time.time()) - issued_ago
        payload: dict[str, object] = {
            "iss": ISSUER,
            "aud": AUDIENCE,
            "sub": str(sub),
            "email": MEMBER_EMAIL,
            "role": "authenticated",
            "aal": "aal1",
            "session_id": "8a1d4c60-b5e2-4f71-9d0c-4e183f9c2b7e",
            "is_anonymous": False,
            "iat": now,
            "exp": now + lifetime,
        }
        header: dict[str, object] = {"kid": self.kid, "typ": "JWT"}
        payload = _apply(payload, claims or {})
        header = _apply(header, headers or {})
        key = self.private_key if signing_key is None else signing_key
        return jwt.encode(
            payload,
            key,  # type: ignore[arg-type]  # a test may sign with any key, even a wrong one
            algorithm=algorithm or self.algorithm,
            headers=header,
        )


def _apply(base: dict[str, object], overrides: Mapping[str, object]) -> dict[str, object]:
    result = dict(base)
    for name, value in overrides.items():
        if value is DROP:
            result.pop(name, None)
        else:
            result[name] = value
    return result


class FakeKeySource:
    """A key source under the test's control.

    Attributes:
        document: The key set it returns.
        failing: When true, every fetch fails.
        calls: How many fetches have started.
        gate: When set, each fetch waits for it before answering.
    """

    def __init__(self, document: Mapping[str, object] | None = None) -> None:
        self.document: Mapping[str, object] = document if document is not None else {"keys": []}
        self.failing = False
        self.calls = 0
        self.gate: asyncio.Event | None = None

    async def fetch_jwks(self) -> Mapping[str, object]:
        """Return the key set, or fail, as the test arranged."""
        self.calls += 1
        if self.gate is not None:
            await self.gate.wait()
        if self.failing:
            raise KeySourceError("the test made the key source fail")
        return self.document


class FakeClock:
    """Monotonic time the test moves by hand."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        """Return the current fake time."""
        return self.now

    def advance(self, seconds: float) -> None:
        """Move time forward."""
        self.now += seconds


class FakeTeam:
    """A `TeamDirectory` held in memory, for tests that need no database.

    The mapping is shared, not copied, so a test can change the team between
    requests and see the next request answered from the change.
    """

    def __init__(self, members: dict[UUID, TeamRole] | None = None) -> None:
        self.members: dict[UUID, TeamRole] = (
            members if members is not None else {MEMBER_ID: "member", ADMIN_ID: "admin"}
        )

    async def role_of(self, user_id: UUID) -> TeamRole | None:
        """Return the user's role, or None if they are not on the team."""
        return self.members.get(user_id)


def auth_settings(**overrides: object) -> Settings:
    """Return settings with auth configured for the fake project, and no database."""
    values: dict[str, object] = {
        "environment": "test",
        "supabase_url": PROJECT_URL,
        "auth_issuer": ISSUER,
        "auth_audience": AUDIENCE,
    }
    values.update(overrides)
    return Settings.model_validate(values)


def auth_app(
    source: FakeKeySource, *, team: TeamDirectory | None = None, **overrides: object
) -> FastAPI:
    """Build the app against a fake key source and, unless given one, a two-person team."""
    return create_app(
        auth_settings(**overrides), jwks=source, team=team if team is not None else FakeTeam()
    )


def bearer(token: str) -> dict[str, str]:
    """Return the headers that send a token."""
    return {"Authorization": f"Bearer {token}"}
