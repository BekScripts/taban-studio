"""Sign-in checked against keys served over real HTTP, as Supabase serves them.

The app is built without a `jwks=` argument, so it fetches the keys with
`SupabaseAuthClient` over `httpx2`, exactly as in production. The key set is
served from 127.0.0.1 by a throwaway server on a free port.
"""

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

from auth_kit import MEMBER_ID, FakeTeam, Issuer, auth_settings, bearer
from taban_api_clients import JWKS_PATH
from taban_studio.app import create_app
from taban_studio.config import Settings

ISSUER = Issuer()


class KeyServer(ThreadingHTTPServer):
    key_set: dict[str, object]
    requests: int


class ServeKeys(BaseHTTPRequestHandler):
    server: KeyServer

    def do_GET(self) -> None:
        self.server.requests += 1
        if self.path != JWKS_PATH:
            self.send_error(404)
            return
        body = json.dumps(self.server.key_set).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002 — the stdlib's name
        """Stay quiet: the test reads the outcome, not the server's log."""


@pytest.fixture
def key_server() -> Iterator[KeyServer]:
    server = KeyServer(("127.0.0.1", 0), ServeKeys)
    server.key_set = ISSUER.key_set()
    server.requests = 0
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server
    server.shutdown()
    server.server_close()


def settings_for(server: KeyServer) -> Settings:
    url = f"http://127.0.0.1:{server.server_address[1]}"
    return auth_settings(supabase_url=url, auth_issuer=f"{url}/auth/v1")


def token_for(server: KeyServer) -> str:
    return ISSUER.token(claims={"iss": f"http://127.0.0.1:{server.server_address[1]}/auth/v1"})


@pytest.mark.integration
def test_a_team_member_is_let_in_with_keys_fetched_over_http(key_server: KeyServer) -> None:
    with TestClient(create_app(settings_for(key_server), team=FakeTeam())) as client:
        first = client.get("/v1/me", headers=bearer(token_for(key_server)))
        second = client.get("/v1/me", headers=bearer(token_for(key_server)))

    assert (first.status_code, second.status_code) == (200, 200)
    assert first.json()["user_id"] == str(MEMBER_ID)
    assert key_server.requests == 1


@pytest.mark.integration
def test_a_key_server_that_answers_404_gives_503(key_server: KeyServer) -> None:
    settings = settings_for(key_server)
    broken = settings.model_copy(update={"supabase_url": f"{settings.supabase_url}missing"})

    with TestClient(create_app(broken, team=FakeTeam())) as client:
        response = client.get("/v1/me", headers=bearer(token_for(key_server)))

    assert (response.status_code, response.json()["code"]) == (503, "auth.unavailable")


@pytest.mark.integration
def test_a_key_server_that_is_down_gives_503(key_server: KeyServer) -> None:
    settings = settings_for(key_server)
    token = token_for(key_server)
    key_server.shutdown()
    key_server.server_close()

    with TestClient(create_app(settings, team=FakeTeam())) as client:
        response = client.get("/v1/me", headers=bearer(token))

    assert (response.status_code, response.json()["code"]) == (503, "auth.unavailable")
