"""Serve the API with throwaway sign-in keys, for the web client's end-to-end test.

Runs in the project environment (no PEP 723 header) because it imports the
`solise_digitals` app. It starts, on 127.0.0.1 only and on free ports:

- a key server publishing one throwaway P-256 public key as a JSON Web Key
  Set, at the path Supabase uses;
- the API, built by `create_app` from ordinary settings that point
  `SUPABASE_URL` at that key server, with a one-person team.

Nothing here swaps a key source or a team by a setting: the API fetches its
keys over HTTP exactly as it would from Supabase. The private key lives only
in this process and is never written anywhere.

When both are listening it prints one JSON line to stdout and nothing else:
`{"base_url": …, "token": …, "user_id": …, "email": …}`, where `token` is a
valid access token for the team member. Logs go to stderr. It serves until
its stdin closes (so a crashed test run leaves nothing listening), or until
SIGINT or SIGTERM.

Usage:
    uv run scripts/serve_test_api.py [--token-lifetime 600]
"""

import argparse
import asyncio
import json
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import UUID

import jwt
import structlog
import uvicorn
from cryptography.hazmat.primitives.asymmetric import ec
from jwt.algorithms import ECAlgorithm

from solise_api_clients import JWKS_PATH
from solise_digitals.app import create_app
from solise_digitals.config import Settings

HOST = "127.0.0.1"
KEY_ID = "serve-test-api"
MEMBER_ID = UUID("5b0e3c1d-7a2f-4e8b-9c6d-1f0a2b3c4d5e")
MEMBER_EMAIL = "e2e-member@solise.example"
AUDIENCE = "authenticated"


def main(argv: list[str] | None = None) -> int:
    """Serve the key server and the API until stdin closes.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code: 0 once the API has stopped.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument(
        "--token-lifetime",
        type=int,
        default=600,
        help="seconds the printed access token stays valid (default: 600)",
    )
    args = parser.parse_args(argv)
    # Logs to stderr: stdout carries only the one JSON line the test reads.
    structlog.configure(logger_factory=structlog.PrintLoggerFactory(sys.stderr))

    private_key = ec.generate_private_key(ec.SECP256R1())
    public_jwk = {
        **ECAlgorithm.to_jwk(private_key.public_key(), as_dict=True),
        "kid": KEY_ID,
        "alg": "ES256",
        "key_ops": ["verify"],
    }
    keys = _start_key_server({"keys": [public_jwk]})
    project_url = f"http://{HOST}:{keys.server_address[1]}"
    issuer = f"{project_url}/auth/v1"
    settings = Settings.model_validate(
        {
            "environment": "test",
            "supabase_url": project_url,
            "auth_issuer": issuer,
            "auth_audience": AUDIENCE,
            "team_members": {str(MEMBER_ID): "member"},
        }
    )

    api_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    api_socket.bind((HOST, 0))
    api_socket.listen(64)
    server = uvicorn.Server(
        uvicorn.Config(create_app(settings), log_level="warning", access_log=False)
    )

    now = int(time.time())
    token = jwt.encode(
        {
            "iss": issuer,
            "aud": AUDIENCE,
            "sub": str(MEMBER_ID),
            "email": MEMBER_EMAIL,
            "role": "authenticated",
            "is_anonymous": False,
            "iat": now,
            "exp": now + args.token_lifetime,
        },
        private_key,
        algorithm="ES256",
        headers={"kid": KEY_ID},
    )
    # The socket is already listening, so a request sent as soon as this line
    # is read waits in the backlog instead of being refused.
    print(
        json.dumps(
            {
                "base_url": f"http://{HOST}:{api_socket.getsockname()[1]}",
                "token": token,
                "user_id": str(MEMBER_ID),
                "email": MEMBER_EMAIL,
            }
        ),
        flush=True,
    )

    def stop_when_stdin_closes() -> None:
        sys.stdin.buffer.read()
        server.should_exit = True

    threading.Thread(target=stop_when_stdin_closes, daemon=True).start()
    try:
        asyncio.run(server.serve(sockets=[api_socket]))
    finally:
        keys.shutdown()
        keys.server_close()
    return 0


class _KeyServer(ThreadingHTTPServer):
    key_set: bytes


class _ServeKeys(BaseHTTPRequestHandler):
    server: _KeyServer

    def do_GET(self) -> None:
        if self.path != JWKS_PATH:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(self.server.key_set)))
        self.end_headers()
        self.wfile.write(self.server.key_set)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002 — the stdlib's name
        """Stay quiet: the API logs its own key fetches."""


def _start_key_server(key_set: dict[str, object]) -> _KeyServer:
    server = _KeyServer((HOST, 0), _ServeKeys)
    server.key_set = json.dumps(key_set).encode()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == "__main__":
    raise SystemExit(main())
