"""Shared fixtures for the taban-api-clients tests: no test here may reach the network.

Every test in this folder runs with real network access switched off: the
transports httpx2 sends through by default, and the socket calls under them,
raise instead. A test reaches a service only through an injected
`httpx2.MockTransport`. `monkeypatch` puts everything back after each test.
"""

import socket

import httpx2
import pytest


class NetworkDeniedError(RuntimeError):
    """A test tried to reach the network. Not an `httpx2.HTTPError`, so no client retries it."""


def _deny(*args: object, **kwargs: object) -> None:
    raise NetworkDeniedError("tests may not reach the network")


async def _deny_async(*args: object, **kwargs: object) -> None:
    raise NetworkDeniedError("tests may not reach the network")


@pytest.fixture(autouse=True)
def _no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(httpx2.AsyncHTTPTransport, "handle_async_request", _deny_async)
    monkeypatch.setattr(httpx2.HTTPTransport, "handle_request", _deny)
    monkeypatch.setattr(socket.socket, "connect", _deny)
    monkeypatch.setattr(socket.socket, "connect_ex", _deny)
    monkeypatch.setattr(socket, "create_connection", _deny)
    monkeypatch.setattr(socket, "getaddrinfo", _deny)
