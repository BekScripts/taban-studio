"""Thin clients for the outside HTTP services Solise Digitals calls.

This module is the package's public API. Consumers import from the package root
only::

    from solise_api_clients import SupabaseAuthClient

Everything re-exported here is a supported contract. Anything not listed in
`__all__` is internal and may change without a version bump.
"""

from solise_api_clients.supabase_auth import (
    JWKS_PATH,
    AuthServiceUnavailableError,
    SupabaseAuthClient,
)

__all__ = ["JWKS_PATH", "AuthServiceUnavailableError", "SupabaseAuthClient"]

__version__ = "0.1.0"
