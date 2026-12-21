"""The five ways the API refuses a request on sign-in grounds.

The caller sees one of five codes, each with one thing to do: sign in
(`token_missing`, `token_invalid`), refresh the session (`token_expired`),
show "not on the team" (`not_team_member`) or retry later (`unavailable`). The
exact reason (`bad_signature`, `wrong_audience` and so on) goes to the log
only, so someone probing the API with forged tokens learns nothing from the
answers. No message ever includes the token.
"""

from __future__ import annotations

from http import HTTPStatus

from taban_studio.errors import ApiError, ErrorCode

_CHALLENGE = {"WWW-Authenticate": "Bearer"}
_INVALID_TOKEN_CHALLENGE = {"WWW-Authenticate": 'Bearer error="invalid_token"'}


class AuthError(ApiError):
    """A request refused because of who is, or isn't, signed in."""


def token_missing() -> AuthError:
    """No `Authorization` header: 401 `auth.token_missing`."""
    return AuthError(
        ErrorCode.AUTH_TOKEN_MISSING,
        HTTPStatus.UNAUTHORIZED,
        "Sign in to use the API.",
        headers=_CHALLENGE,
        reason="missing_header",
    )


def token_invalid(reason: str) -> AuthError:
    """A token that is malformed, forged, or not meant for this API: 401.

    Args:
        reason: Why, for the log only.

    Returns:
        A 401 `auth.token_invalid` error.
    """
    return AuthError(
        ErrorCode.AUTH_TOKEN_INVALID,
        HTTPStatus.UNAUTHORIZED,
        "The sign-in token is not valid. Sign in again.",
        headers=_INVALID_TOKEN_CHALLENGE,
        reason=reason,
    )


def token_expired() -> AuthError:
    """A genuine token past its expiry: 401 `auth.token_expired`."""
    return AuthError(
        ErrorCode.AUTH_TOKEN_EXPIRED,
        HTTPStatus.UNAUTHORIZED,
        "Your session has expired. Sign in again.",
        headers=_INVALID_TOKEN_CHALLENGE,
        reason="expired",
    )


def not_team_member() -> AuthError:
    """A genuine token for someone not on the team: 403 `auth.not_team_member`."""
    return AuthError(
        ErrorCode.AUTH_NOT_TEAM_MEMBER,
        HTTPStatus.FORBIDDEN,
        "This account is not on the Taban Digital team.",
        reason="not_on_team",
        log_level="warning",
    )


def unavailable(reason: str) -> AuthError:
    """Tokens cannot be checked at all: 503 `auth.unavailable`.

    Args:
        reason: Why, for the log only: `not_configured`, or why the signing
            keys could not be had.

    Returns:
        A 503 `auth.unavailable` error, logged at error level: someone should act.
    """
    return AuthError(
        ErrorCode.AUTH_UNAVAILABLE,
        HTTPStatus.SERVICE_UNAVAILABLE,
        "Sign-in checks are unavailable right now. Try again shortly.",
        reason=reason,
        log_level="error",
    )
