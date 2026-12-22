"""Every request's body is limited: 2 MiB counted as it is read, and JSON nesting."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from auth_kit import FakeKeySource, Issuer, auth_app, bearer
from taban_studio.limits import (
    MAX_BODY_BYTES,
    MAX_JSON_DEPTH,
    RequestLimitsMiddleware,
    json_depth_exceeds,
)

if TYPE_CHECKING:
    from starlette.types import Message, Receive, Scope, Send

ISSUER = Issuer()
SAVE = f"/v1/sites/{uuid4()}/versions"


def nested(levels: int) -> bytes:
    """A save body whose site file holds arrays nested `levels` deep."""
    return b'{"base_version_id": null, "site_file": {"x": ' + b"[" * levels + b"]" * levels + b"}}"


# Measuring depth


@pytest.mark.unit
@pytest.mark.parametrize(
    ("text", "limit", "exceeds"),
    [
        (b"{}", 1, False),
        (b'{"a": [1, {"b": []}]}', 4, False),
        (b'{"a": [1, {"b": []}]}', 3, True),
        (b'{"a": "[[[[[[[["}', 1, False),
        (b'{"a": "\\"[[[["}', 1, False),
        (b'{"a": "x\\\\"}', 1, False),
        (b"[" * 65 + b"]" * 65, 64, True),
        (b"[" * 64 + b"]" * 64, 64, False),
    ],
)
def test_measures_nesting_without_counting_brackets_in_strings(
    text: bytes, limit: int, exceeds: bool
) -> None:
    assert json_depth_exceeds(text, limit) is exceeds


# Through the API


@pytest.fixture
def client() -> TestClient:
    return TestClient(auth_app(FakeKeySource(ISSUER.key_set())))


def assert_problem(response: object, status: int, code: str) -> dict[str, object]:
    from httpx2 import Response

    assert isinstance(response, Response)
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/problem+json"
    assert response.headers["x-request-id"]
    body: dict[str, object] = response.json()
    assert body["code"] == code
    return body


@pytest.mark.unit
@pytest.mark.parametrize("levels", [MAX_JSON_DEPTH + 1, 500, 5_000, 100_000])
def test_json_nested_too_deep_is_refused_with_a_short_location(
    client: TestClient, levels: int
) -> None:
    response = client.post(
        SAVE,
        headers={**bearer(ISSUER.token()), "Content-Type": "application/json"},
        content=nested(levels),
    )

    body = assert_problem(response, 422, "request.invalid")
    assert body["errors"] == [
        {
            "location": "body",
            "code": "json_too_deep",
            "message": f"JSON nested more than {MAX_JSON_DEPTH} levels deep is not accepted.",
        }
    ]


@pytest.mark.unit
def test_deep_json_is_refused_even_before_sign_in(client: TestClient) -> None:
    response = client.post(
        SAVE, headers={"Content-Type": "application/json"}, content=nested(100_000)
    )

    assert_problem(response, 422, "request.invalid")


@pytest.mark.unit
def test_a_body_over_2_mib_with_an_honest_length_is_refused(client: TestClient) -> None:
    response = client.post(
        SAVE,
        headers={**bearer(ISSUER.token()), "Content-Type": "application/json"},
        content=b" " * (MAX_BODY_BYTES + 1),
    )

    body = assert_problem(response, 413, "request.too_large")
    assert body["title"] == "Content Too Large"
    assert body["detail"] == "The request body is larger than the 2 MiB allowed."


@pytest.mark.unit
def test_a_streamed_body_over_2_mib_is_refused(client: TestClient) -> None:
    def chunks() -> object:
        for _ in range(3):
            yield b" " * (1024 * 1024)

    response = client.post(
        SAVE,
        headers={**bearer(ISSUER.token()), "Content-Type": "application/json"},
        content=chunks(),  # type: ignore[arg-type]  # a generator streams with no length
    )

    assert_problem(response, 413, "request.too_large")


# At the ASGI level: what a client may claim about the length


class Downstream:
    """The app behind the limits: records what it was given."""

    def __init__(self) -> None:
        self.called = False
        self.body = b""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        self.called = True
        message = await receive()
        self.body = message.get("body", b"")
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})


async def run(
    headers: list[tuple[bytes, bytes]], chunks: list[bytes]
) -> tuple[Downstream, list[Message]]:
    downstream = Downstream()
    limits = RequestLimitsMiddleware(downstream)
    pending: list[Message] = [
        {"type": "http.request", "body": chunk, "more_body": i < len(chunks) - 1}
        for i, chunk in enumerate(chunks)
    ]
    sent: list[Message] = []

    async def receive() -> Message:
        return pending.pop(0) if pending else {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        sent.append(message)

    scope: Scope = {"type": "http", "method": "POST", "path": SAVE, "headers": headers}
    await limits(scope, receive, send)
    return downstream, sent


def _status(sent: list[Message]) -> int:
    return int(next(m["status"] for m in sent if m["type"] == "http.response.start"))


OVER = MAX_BODY_BYTES + 1
JSON = (b"content-type", b"application/json")


@pytest.mark.unit
@pytest.mark.parametrize(
    "headers",
    [
        [JSON, (b"content-length", str(OVER).encode())],
        [JSON, (b"content-length", b"100")],
        [JSON],
        [JSON, (b"content-length", b"not-a-number")],
    ],
    ids=["honest length", "false length", "no length", "unreadable length"],
)
@pytest.mark.parametrize("pieces", [1, 3], ids=["one piece", "chunked"])
async def test_2_mib_and_one_byte_is_refused_however_the_length_is_given(
    headers: list[tuple[bytes, bytes]], pieces: int
) -> None:
    size, rest = divmod(OVER, pieces)
    chunks = [b" " * size] * pieces
    chunks[-1] += b" " * rest

    downstream, sent = await run(headers, chunks)

    assert _status(sent) == 413
    assert downstream.called is False


@pytest.mark.unit
async def test_exactly_2_mib_is_passed_on_whole() -> None:
    body = b" " * MAX_BODY_BYTES

    downstream, sent = await run([JSON], [body[: MAX_BODY_BYTES // 2], body[MAX_BODY_BYTES // 2 :]])

    assert _status(sent) == 204
    assert downstream.body == body


@pytest.mark.unit
async def test_json_at_the_depth_limit_is_passed_on() -> None:
    body = json.dumps({"a": json.loads("[" * (MAX_JSON_DEPTH - 1) + "]" * (MAX_JSON_DEPTH - 1))})

    downstream, sent = await run([JSON], [body.encode()])

    assert _status(sent) == 204
    assert downstream.called is True


@pytest.mark.unit
async def test_deep_brackets_in_a_body_that_is_not_json_are_not_measured() -> None:
    downstream, sent = await run([(b"content-type", b"text/plain")], [b"[" * 1_000])

    assert _status(sent) == 204
    assert downstream.called is True
