import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable

import httpx2
import pytest

from solise_api_clients import JWKS_PATH, AuthServiceUnavailableError, SupabaseAuthClient

PROJECT = "https://example-ref.supabase.example"
KEY_SET = {"keys": [{"kid": "k1", "kty": "EC", "crv": "P-256", "x": "x", "y": "y"}]}

Handler = Callable[[httpx2.Request], Awaitable[httpx2.Response]]


def client_for(
    handler: Handler, *, deadline_seconds: float = 5.0, max_bytes: int = 64 * 1024
) -> SupabaseAuthClient:
    http = httpx2.AsyncClient(transport=httpx2.MockTransport(handler))
    return SupabaseAuthClient(http, PROJECT, deadline_seconds=deadline_seconds, max_bytes=max_bytes)


def answer(response: httpx2.Response) -> Handler:
    async def handler(request: httpx2.Request) -> httpx2.Response:
        return response

    return handler


@pytest.mark.unit
async def test_fetches_the_key_set_from_the_projects_jwks_path() -> None:
    seen: list[str] = []

    async def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(str(request.url))
        return httpx2.Response(200, json=KEY_SET)

    keys = await client_for(handler).fetch_jwks()

    assert keys == KEY_SET
    assert seen == [PROJECT + JWKS_PATH]


@pytest.mark.unit
async def test_a_trailing_slash_on_the_project_url_is_ignored() -> None:
    http = httpx2.AsyncClient(transport=httpx2.MockTransport(answer(httpx2.Response(200))))

    client = SupabaseAuthClient(http, PROJECT + "/")

    assert client.jwks_url == PROJECT + JWKS_PATH


@pytest.mark.unit
async def test_refuses_an_answer_other_than_200() -> None:
    client = client_for(answer(httpx2.Response(500, json=KEY_SET)))

    with pytest.raises(AuthServiceUnavailableError, match="HTTP 500"):
        await client.fetch_jwks()


@pytest.mark.unit
async def test_does_not_follow_a_redirect() -> None:
    redirect = httpx2.Response(302, headers={"Location": "https://elsewhere.example/keys"})

    with pytest.raises(AuthServiceUnavailableError, match="HTTP 302"):
        await client_for(answer(redirect)).fetch_jwks()


@pytest.mark.unit
async def test_a_connection_failure_is_reported_without_detail() -> None:
    async def handler(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("refused", request=request)

    with pytest.raises(AuthServiceUnavailableError, match="failed: ConnectError"):
        await client_for(handler).fetch_jwks()


@pytest.mark.unit
async def test_a_slow_answer_runs_into_the_deadline() -> None:
    async def handler(request: httpx2.Request) -> httpx2.Response:
        await asyncio.sleep(1)
        return httpx2.Response(200, json=KEY_SET)

    with pytest.raises(AuthServiceUnavailableError, match="timed out"):
        await client_for(handler, deadline_seconds=0.05).fetch_jwks()


@pytest.mark.unit
async def test_the_deadline_covers_the_whole_body_not_each_read() -> None:
    async def drip() -> AsyncIterator[bytes]:
        for _ in range(20):
            await asyncio.sleep(0.01)
            yield b" "

    async def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(200, content=drip())

    with pytest.raises(AuthServiceUnavailableError, match="timed out"):
        await client_for(handler, deadline_seconds=0.05).fetch_jwks()


@pytest.mark.unit
async def test_stops_reading_once_the_body_passes_the_cap() -> None:
    chunks_sent = 0

    async def endless() -> AsyncIterator[bytes]:
        nonlocal chunks_sent
        while True:
            chunks_sent += 1
            yield b"x" * 1024

    async def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(200, content=endless())

    with pytest.raises(AuthServiceUnavailableError, match="larger than 4096 bytes"):
        await client_for(handler, max_bytes=4096).fetch_jwks()
    assert chunks_sent == 5


@pytest.mark.unit
async def test_refuses_a_body_that_is_not_json() -> None:
    client = client_for(answer(httpx2.Response(200, content=b"<html>")))

    with pytest.raises(AuthServiceUnavailableError, match="not valid JSON"):
        await client.fetch_jwks()


@pytest.mark.unit
@pytest.mark.parametrize("document", [[], {"keys": "k1"}, {"key": []}, "keys"])
async def test_refuses_json_that_is_not_a_key_set(document: object) -> None:
    body = json.dumps(document).encode()
    client = client_for(answer(httpx2.Response(200, content=body)))

    with pytest.raises(AuthServiceUnavailableError, match="not a JSON Web Key Set"):
        await client.fetch_jwks()
