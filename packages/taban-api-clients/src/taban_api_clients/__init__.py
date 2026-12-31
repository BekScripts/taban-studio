"""Thin clients for the outside services and programs Taban Studio calls.

This module is the package's public API. Consumers import from the package root
only::

    from taban_api_clients import SupabaseAuthClient

Everything re-exported here is a supported contract. Anything not listed in
`__all__` is internal and may change without a version bump.
"""

from taban_api_clients.netlify import NETLIFY_API_URL, NetlifyClient
from taban_api_clients.site_builder import NodeSiteBuilder
from taban_api_clients.supabase_auth import (
    JWKS_PATH,
    AuthServiceUnavailableError,
    SupabaseAuthClient,
)

__all__ = [
    "JWKS_PATH",
    "NETLIFY_API_URL",
    "AuthServiceUnavailableError",
    "NetlifyClient",
    "NodeSiteBuilder",
    "SupabaseAuthClient",
]

__version__ = "0.1.0"
