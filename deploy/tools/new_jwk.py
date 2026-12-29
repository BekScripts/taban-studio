"""Print a new ES256 signing key for Supabase Auth, as a private JWK.

Run by `deploy/stack.py secrets` inside the API's image, with no network, so
the server needs no Python packages. The output is a secret: `stack.py` reads
it from the pipe and writes it to a file only the auth container can read.
"""

from __future__ import annotations

import base64
import json
import secrets
import sys

from cryptography.hazmat.primitives.asymmetric import ec


def _encode(number: int) -> str:
    return base64.urlsafe_b64encode(number.to_bytes(32, "big")).rstrip(b"=").decode()


def new_signing_key() -> dict[str, object]:
    """Make an EC P-256 key with a random key id.

    Returns:
        The private JWK. `key_ops` holds `sign`: GoTrue signs users' tokens
        with the one key that has it.
    """
    numbers = ec.generate_private_key(ec.SECP256R1()).private_numbers()
    return {
        "kty": "EC",
        "crv": "P-256",
        "alg": "ES256",
        "use": "sig",
        "key_ops": ["sign", "verify"],
        "kid": secrets.token_hex(16),
        "x": _encode(numbers.public_numbers.x),
        "y": _encode(numbers.public_numbers.y),
        "d": _encode(numbers.private_value),
    }


if __name__ == "__main__":
    sys.stdout.write(json.dumps(new_signing_key()))
