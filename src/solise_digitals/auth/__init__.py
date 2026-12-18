"""Who is making a request: Supabase sign-in tokens, checked on every route.

Routes use `CurrentMember`; `app.py` builds the `KeyStore` and `TokenVerifier`.
ADR 0018 records the design and its limits.
"""

from solise_digitals.auth.dependency import CurrentMember, bearer_scheme, current_member
from solise_digitals.auth.errors import AuthError
from solise_digitals.auth.keys import JwksSource, KeySourceError, KeyStore, SigningKey
from solise_digitals.auth.tokens import ALLOWED_ALGORITHMS, Claims, TokenVerifier

__all__ = [
    "ALLOWED_ALGORITHMS",
    "AuthError",
    "Claims",
    "CurrentMember",
    "JwksSource",
    "KeySourceError",
    "KeyStore",
    "SigningKey",
    "TokenVerifier",
    "bearer_scheme",
    "current_member",
]
