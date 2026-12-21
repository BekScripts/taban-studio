"""Who is making a request: Supabase sign-in tokens, checked on every route.

Routes use `CurrentMember`; `app.py` builds the `KeyStore` and `TokenVerifier`.
ADR 0018 records the design and its limits.
"""

from taban_studio.auth.dependency import CurrentMember, bearer_scheme, current_member
from taban_studio.auth.errors import AuthError
from taban_studio.auth.keys import JwksSource, KeySourceError, KeyStore, SigningKey
from taban_studio.auth.tokens import ALLOWED_ALGORITHMS, Claims, TokenVerifier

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
