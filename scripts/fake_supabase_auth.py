"""A fake Supabase Auth for tests: just what the team app's sign-in, refresh and sign-out use.

Used by `scripts/serve_test_api.py`, and imported by tests. It serves, under
`/auth/v1`, the endpoints auth-js 2.120 calls:

- `POST /token?grant_type=password`: sign in with an email and password;
- `POST /token?grant_type=refresh_token`: refresh, rotating the refresh token;
- `POST /logout?scope=local|global|others`: sign out;
- `GET /user`: the signed-in user;
- `GET /.well-known/jwks.json`: the public signing key, which the API trusts too.

Refresh tokens rotate as Supabase rotates them. The previous token is still
accepted for `REUSE_INTERVAL` seconds after it was replaced, and for as long as
it is the parent of the active one; either way it is answered with the active
token, not a new one. Any older token revokes the whole session.

A test-only control path, `/__fake__/…`, sets an outage, the token lifetime,
or the fake's clock, revokes a user's sessions, and reports counts. It exists
only here: nothing in the API or the team app can switch to it.

The users are fictional and fixed; see `USERS`.
"""

from __future__ import annotations

import json
import secrets
import threading
import time
import uuid
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import TYPE_CHECKING, Literal
from urllib.parse import parse_qs, urlsplit

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from jwt.algorithms import ECAlgorithm

if TYPE_CHECKING:
    from collections.abc import Mapping

PUBLISHABLE_KEY = "sb_publishable_fake_for_tests_only"
"""The `apikey` the fake expects. Fake, public, and useless anywhere else."""

REUSE_INTERVAL = 10.0
"""Seconds a replaced refresh token is still accepted, as Supabase's default."""

KEY_ID = "fake-supabase-auth"

Outage = Literal["none", "error", "hang"]
_OUTAGES: dict[str, Outage] = {"none": "none", "error": "error", "hang": "hang"}


@dataclass(frozen=True)
class FakeUser:
    """A fictional account.

    Attributes:
        id: The user id.
        email: The sign-in email.
        password: The password.
        rate_limited: Whether every sign-in attempt is answered 429.
    """

    id: uuid.UUID
    email: str
    password: str
    rate_limited: bool = False


USERS = {
    "member": FakeUser(
        uuid.UUID("5b0e3c1d-7a2f-4e8b-9c6d-1f0a2b3c4d5e"),
        "e2e-member@solise.example",
        "member-password-1",
    ),
    "admin": FakeUser(
        uuid.UUID("7c1f4d2e-8b3a-4f9c-8d7e-2a1b3c4d5e6f"),
        "e2e-admin@solise.example",
        "admin-password-1",
    ),
    "stranger": FakeUser(
        uuid.UUID("9d2a5e3f-1c4b-4a8d-9e8f-3b2c4d5e6f70"),
        "e2e-stranger@solise.example",
        "stranger-password-1",
    ),
    "limited": FakeUser(
        uuid.UUID("0e3b6f4a-2d5c-4b9e-8f90-4c3d5e6f7081"),
        "e2e-limited@solise.example",
        "limited-password-1",
        rate_limited=True,
    ),
}
"""The fixed fictional accounts, by role in the tests."""


@dataclass
class _Session:
    user: FakeUser
    active: str
    parent: str | None = None
    replaced_at: float = 0.0
    retired: set[str] = field(default_factory=set)
    revoked: bool = False


@dataclass
class Stats:
    """How many times each endpoint was used, for tests to assert on."""

    password_attempts: int = 0
    password_grants: int = 0
    refresh_grants: int = 0
    reuse_revocations: int = 0
    logouts: int = 0


class FakeSupabaseAuth:
    """The fake's state: a signing key, the users, the sessions and the switches.

    Args:
        token_lifetime: Seconds an access token is valid.
    """

    def __init__(self, token_lifetime: int = 3600) -> None:
        self._key = ec.generate_private_key(ec.SECP256R1())
        self._lock = threading.Lock()
        self._sessions: dict[str, _Session] = {}
        self._session_of_token: dict[str, str] = {}
        self._clock_offset = 0.0
        self.token_lifetime = token_lifetime
        self.outage: Outage = "none"
        self.outage_covers_keys = False
        self.stats = Stats()
        self.issuer = ""

    @property
    def jwk(self) -> dict[str, object]:
        """The public signing key, in Supabase's documented shape."""
        return {
            **ECAlgorithm.to_jwk(self._key.public_key(), as_dict=True),
            "kid": KEY_ID,
            "alg": "ES256",
            "key_ops": ["verify"],
        }

    def hanging(self) -> bool:
        """Whether requests are currently held open, as in a hang outage."""
        return self.outage == "hang"

    def now(self) -> float:
        """The fake's clock: real time, plus whatever the tests advanced it by."""
        return time.time() + self._clock_offset

    def advance(self, seconds: float) -> None:
        """Move the fake's clock forward, for the reuse window. Tokens use real time."""
        with self._lock:
            self._clock_offset += seconds

    def access_token(self, user: FakeUser, session_id: str, lifetime: int | None = None) -> str:
        """Sign an access token like Supabase's for a signed-in user."""
        issued = int(time.time())
        return jwt.encode(
            {
                "iss": self.issuer,
                "aud": "authenticated",
                "sub": str(user.id),
                "email": user.email,
                "role": "authenticated",
                "aal": "aal1",
                "session_id": session_id,
                "is_anonymous": False,
                "iat": issued,
                "exp": issued + (self.token_lifetime if lifetime is None else lifetime),
            },
            self._key,
            algorithm="ES256",
            headers={"kid": KEY_ID},
        )

    def sign_in(self, email: str, password: str) -> tuple[int, dict[str, object]]:
        """Answer a password grant."""
        with self._lock:
            self.stats.password_attempts += 1
        user = next((u for u in USERS.values() if u.email == email), None)
        if user is not None and user.rate_limited:
            return 429, _error(429, "over_request_rate_limit", "Request rate limit reached")
        if user is None or not secrets.compare_digest(user.password, password):
            return 400, _error(400, "invalid_credentials", "Invalid login credentials")
        with self._lock:
            self.stats.password_grants += 1
            session_id = str(uuid.uuid4())
            token = _refresh_token()
            self._sessions[session_id] = _Session(user=user, active=token)
            self._session_of_token[token] = session_id
        return 200, self._session_body(user, session_id, token)

    def refresh(self, token: str) -> tuple[int, dict[str, object]]:
        """Answer a refresh grant, with Supabase's rotation and reuse rules."""
        with self._lock:
            self.stats.refresh_grants += 1
            session_id = self._session_of_token.get(token, "")
            session = self._sessions.get(session_id)
            if session is None or session.revoked:
                return 400, _error(
                    400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found"
                )
            if token == session.active:
                new = _refresh_token()
                session.retired.add(token)
                session.parent, session.active, session.replaced_at = token, new, self.now()
                self._session_of_token[new] = session_id
                return 200, self._session_body(session.user, session_id, new)
            reusable = token == session.parent or (
                token in session.retired and self.now() - session.replaced_at <= REUSE_INTERVAL
            )
            if reusable:
                return 200, self._session_body(session.user, session_id, session.active)
            session.revoked = True
            self.stats.reuse_revocations += 1
            return 400, _error(
                400, "refresh_token_already_used", "Invalid Refresh Token: Already Used"
            )

    def sign_out(self, access_token: str, scope: str) -> int:
        """Revoke this session (`local`), every session of the user (`global`), or the others."""
        claims = self._verify(access_token)
        if claims is None:
            return 401
        with self._lock:
            self.stats.logouts += 1
            own = str(claims.get("session_id"))
            user_id = str(claims.get("sub"))
            for session_id, session in self._sessions.items():
                if str(session.user.id) != user_id:
                    continue
                if (
                    (scope == "local" and session_id == own)
                    or scope == "global"
                    or (scope == "others" and session_id != own)
                ):
                    session.revoked = True
        return 204

    def user(self, access_token: str) -> tuple[int, dict[str, object]]:
        """Answer `GET /user` for a valid, unrevoked session."""
        claims = self._verify(access_token)
        if claims is None:
            return 401, _error(401, "bad_jwt", "invalid JWT")
        with self._lock:
            session = self._sessions.get(str(claims.get("session_id")))
            if session is None or session.revoked:
                return 403, _error(403, "session_not_found", "Session not found")
            return 200, _user_body(session.user)

    def revoke_user(self, email: str) -> None:
        """Revoke every session of a user, as an admin would."""
        with self._lock:
            for session in self._sessions.values():
                if session.user.email == email:
                    session.revoked = True

    def _verify(self, token: str) -> dict[str, object] | None:
        try:
            claims: dict[str, object] = jwt.decode(
                token,
                self._key.public_key(),
                algorithms=["ES256"],
                audience="authenticated",
                options={"verify_exp": False},
            )
        except jwt.InvalidTokenError:
            return None
        return claims

    def _session_body(self, user: FakeUser, session_id: str, refresh: str) -> dict[str, object]:
        issued = int(time.time())
        return {
            "access_token": self.access_token(user, session_id),
            "token_type": "bearer",
            "expires_in": self.token_lifetime,
            "expires_at": issued + self.token_lifetime,
            "refresh_token": refresh,
            "user": _user_body(user),
        }


def _refresh_token() -> str:
    return secrets.token_urlsafe(16)


def _error(status: int, code: str, message: str) -> dict[str, object]:
    return {"code": status, "error_code": code, "msg": message}


def _user_body(user: FakeUser) -> dict[str, object]:
    stamp = "2026-12-01T00:00:00Z"
    return {
        "id": str(user.id),
        "aud": "authenticated",
        "role": "authenticated",
        "email": user.email,
        "email_confirmed_at": stamp,
        "phone": "",
        "app_metadata": {"provider": "email", "providers": ["email"]},
        "user_metadata": {},
        "identities": [],
        "created_at": stamp,
        "updated_at": stamp,
        "is_anonymous": False,
    }


class FakeAuthServer(ThreadingHTTPServer):
    """An HTTP server for one `FakeSupabaseAuth`, on 127.0.0.1."""

    daemon_threads = True
    auth: FakeSupabaseAuth

    @property
    def project_url(self) -> str:
        """The URL to use as `SUPABASE_URL`."""
        return f"http://127.0.0.1:{self.server_address[1]}"


class _Handler(BaseHTTPRequestHandler):
    server: FakeAuthServer
    protocol_version = "HTTP/1.1"

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        auth = self.server.auth
        if path.startswith("/__fake__/"):
            self._control("GET", path)
            return
        if path == "/auth/v1/.well-known/jwks.json":
            if self._down(covers_keys=True):
                return
            self._send(200, {"keys": [auth.jwk]})
            return
        if self._down() or not self._key_ok():
            return
        if path == "/auth/v1/user":
            self._send(*auth.user(self._bearer()))
            return
        self._send(404, _error(404, "not_found", "Not found"))

    def do_POST(self) -> None:
        parts = urlsplit(self.path)
        auth = self.server.auth
        body = self._body()
        if parts.path.startswith("/__fake__/"):
            self._control("POST", parts.path, body)
            return
        if self._down() or not self._key_ok():
            return
        query = parse_qs(parts.query)
        if parts.path == "/auth/v1/token":
            grant = query.get("grant_type", [""])[0]
            if grant == "password":
                self._send(*auth.sign_in(str(body.get("email", "")), str(body.get("password", ""))))
            elif grant == "refresh_token":
                self._send(*auth.refresh(str(body.get("refresh_token", ""))))
            else:
                self._send(400, _error(400, "validation_failed", "Unsupported grant type"))
            return
        if parts.path == "/auth/v1/logout":
            status = auth.sign_out(self._bearer(), query.get("scope", ["global"])[0])
            self._send(status, None)
            return
        self._send(404, _error(404, "not_found", "Not found"))

    def _control(self, method: str, path: str, body: Mapping[str, object] | None = None) -> None:
        auth = self.server.auth
        body = body or {}
        if method == "GET" and path == "/__fake__/stats":
            self._send(200, vars(auth.stats))
        elif method == "POST" and path == "/__fake__/outage":
            auth.outage = _OUTAGES.get(str(body.get("mode", "none")), "none")
            auth.outage_covers_keys = bool(body.get("keys", False))
            self._send(200, {"outage": auth.outage})
        elif method == "POST" and path == "/__fake__/token-lifetime":
            auth.token_lifetime = int(str(body.get("seconds", 3600)))
            self._send(200, {"seconds": auth.token_lifetime})
        elif method == "POST" and path == "/__fake__/advance":
            auth.advance(float(str(body.get("seconds", 0))))
            self._send(200, {})
        elif method == "POST" and path == "/__fake__/revoke":
            auth.revoke_user(str(body.get("email", "")))
            self._send(200, {})
        else:
            self._send(404, {})

    def _down(self, *, covers_keys: bool = False) -> bool:
        auth = self.server.auth
        if auth.outage == "none" or (covers_keys and not auth.outage_covers_keys):
            return False
        if auth.outage == "hang":
            # Hold the request open until the outage ends, or for a minute at most.
            for _ in range(600):
                if not auth.hanging():
                    break
                time.sleep(0.1)
        self._send(503, _error(503, "unexpected_failure", "Service unavailable"))
        return True

    def _key_ok(self) -> bool:
        if self.headers.get("apikey") == PUBLISHABLE_KEY:
            return True
        self._send(401, {"message": "Invalid API key"})
        return False

    def _bearer(self) -> str:
        value = self.headers.get("Authorization", "")
        return value[7:] if value.lower().startswith("bearer ") else ""

    def _body(self) -> dict[str, object]:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            data = json.loads(self.rfile.read(length))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    def _send(self, status: int, body: object) -> None:
        payload = b"" if body is None else json.dumps(body).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the client gave up, as a deadline-bound client does

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002 — the stdlib's name
        """Stay quiet: tests read the outcome, not the server's log."""


def start_fake_auth(token_lifetime: int = 3600) -> FakeAuthServer:
    """Start the fake on 127.0.0.1, on a free port, in a background thread.

    Args:
        token_lifetime: Seconds an access token is valid.

    Returns:
        The running server; stop it with `shutdown()` and `server_close()`.
    """
    server = FakeAuthServer(("127.0.0.1", 0), _Handler)
    server.auth = FakeSupabaseAuth(token_lifetime)
    server.auth.issuer = f"{server.project_url}/auth/v1"
    threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
    return server
