"""Reading the bearer token from a request's `Authorization` header."""

from __future__ import annotations

from typing import TYPE_CHECKING

from solise_digitals.auth.errors import token_invalid, token_missing

if TYPE_CHECKING:
    from collections.abc import Sequence

MAX_HEADER_BYTES = 8 * 1024
"""The longest `Authorization` header read. A Supabase access token is about 1 KiB."""


def bearer_token(values: Sequence[str]) -> str:
    """Return the token from the request's `Authorization` headers.

    Args:
        values: Every `Authorization` header the request carried.

    Returns:
        The token, not yet checked in any way.

    Raises:
        AuthError: `auth.token_missing` when there is no header;
            `auth.token_invalid` when there is more than one, it is longer than
            `MAX_HEADER_BYTES`, or it is not exactly `Bearer <token>` (the
            scheme in any case).
    """
    if not values:
        raise token_missing()
    if len(values) > 1:
        raise token_invalid("malformed_header")
    value = values[0]
    if len(value.encode()) > MAX_HEADER_BYTES:
        raise token_invalid("malformed_header")
    parts = value.split()
    if len(parts) != 2 or parts[0].lower() != "bearer":  # the scheme, then the token
        raise token_invalid("malformed_header")
    return parts[1]
