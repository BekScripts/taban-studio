"""One error shape for every failure, a request id on every response, nothing leaked."""

from collections.abc import AsyncIterator
from http import HTTPStatus
from typing import Any

import httpx2
import pytest
import structlog
from fastapi import APIRouter, FastAPI, Security
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import Message, Receive, Scope, Send

from auth_kit import FakeKeySource, Issuer, auth_app, bearer
from taban_studio.auth import current_member
from taban_studio.errors import ApiError, ErrorCode, field_location
from taban_studio.middleware import RequestContextMiddleware

ISSUER = Issuer()
Problem = dict[str, Any]
LEAKY_DETAIL = "db password is hunter2 at /srv/taban/settings.py"


class Business(BaseModel):
    name: str
    phone: str


class NewClient(BaseModel):
    business: Business
    tags: list[str] = []


def build_app() -> FastAPI:
    """The real app, plus routes that fail in each way a route can."""
    app = auth_app(FakeKeySource(ISSUER.key_set()))
    router = APIRouter(prefix="/v1", dependencies=[Security(current_member)])

    @router.post("/forms")
    async def submit_form(body: NewClient, limit: int = 10) -> dict[str, str]:
        return {"name": body.business.name}

    @router.get("/boom")
    async def boom() -> None:
        raise RuntimeError(LEAKY_DETAIL)

    @router.get("/teapot")
    async def teapot() -> None:
        raise StarletteHTTPException(status_code=409, detail=LEAKY_DETAIL)

    @router.get("/gone")
    async def gone() -> None:
        raise ApiError(
            ErrorCode.REQUEST_NOT_FOUND,
            HTTPStatus.NOT_FOUND,
            "That client does not exist.",
            headers={"Cache-Control": "no-store"},
        )

    app.include_router(router)
    return app


@pytest.fixture
def client() -> TestClient:
    return TestClient(build_app())


def auth() -> dict[str, str]:
    """Headers with a token signed now: one made at import expires in a long run."""
    return bearer(ISSUER.token())


def assert_problem(response: httpx2.Response, status: int, code: str) -> Problem:
    body: Problem = response.json()
    assert response.status_code == status
    assert response.headers["content-type"] == "application/problem+json"
    assert body["code"] == code
    assert body["status"] == status
    assert body["request_id"] == response.headers["x-request-id"]
    return body


@pytest.mark.unit
def test_validation_errors_name_each_field_at_fault(client: TestClient) -> None:
    response = client.post("/v1/forms", headers=auth(), json={"business": {"phone": 5}})

    body = assert_problem(response, 422, "request.invalid")
    assert body["title"] == "Unprocessable Content"
    assert body["detail"] == "The request has 2 problems."
    assert body["errors"] == [
        {"location": "body.business.name", "code": "missing", "message": "Field required"},
        {
            "location": "body.business.phone",
            "code": "string_type",
            "message": "Input should be a valid string",
        },
    ]


@pytest.mark.unit
def test_validation_errors_never_repeat_the_value_sent(client: TestClient) -> None:
    response = client.post(
        "/v1/forms",
        headers=auth(),
        json={"business": {"name": "Acme", "phone": "1"}, "tags": [LEAKY_DETAIL, {"x": 1}]},
    )

    body = assert_problem(response, 422, "request.invalid")
    assert body["errors"] == [
        {
            "location": "body.tags[1]",
            "code": "string_type",
            "message": "Input should be a valid string",
        }
    ]
    assert LEAKY_DETAIL not in response.text


@pytest.mark.unit
def test_a_query_parameter_is_located_in_the_query(client: TestClient) -> None:
    response = client.post(
        "/v1/forms?limit=many",
        headers=auth(),
        json={"business": {"name": "Acme", "phone": "1"}},
    )

    body = assert_problem(response, 422, "request.invalid")
    assert [error["location"] for error in body["errors"]] == ["query.limit"]


@pytest.mark.unit
def test_a_body_that_is_not_json_is_located_at_the_body(client: TestClient) -> None:
    response = client.post(
        "/v1/forms",
        headers={**auth(), "Content-Type": "application/json"},
        content=b'{"business": ',
    )

    body = assert_problem(response, 422, "request.invalid")
    assert [(e["location"], e["code"]) for e in body["errors"]] == [("body", "json_invalid")]


@pytest.mark.unit
def test_an_unknown_route_is_a_problem(client: TestClient) -> None:
    response = client.get("/v1/nowhere")

    body = assert_problem(response, 404, "request.not_found")
    assert "errors" not in body


@pytest.mark.unit
def test_a_wrong_method_is_a_problem_with_the_allowed_methods(client: TestClient) -> None:
    response = client.delete("/v1/me", headers=auth())

    body = assert_problem(response, 405, "request.method_not_allowed")
    assert body["detail"] == "This address does not accept DELETE."
    assert response.headers["allow"] == "GET"


@pytest.mark.unit
def test_an_unexpected_exception_is_a_generic_500_with_details_only_in_the_log(
    client: TestClient,
) -> None:
    with structlog.testing.capture_logs() as logs:
        response = client.get("/v1/boom", headers=auth())

    body = assert_problem(response, 500, "internal")
    assert body["detail"] == (
        "Something went wrong on our side. Quote the request id if you report it."
    )
    assert LEAKY_DETAIL not in response.text
    assert "Traceback" not in response.text
    logged = next(entry for entry in logs if entry["event"] == "unhandled exception")
    assert logged["exc_info"] is True
    assert logged["log_level"] == "error"


@pytest.mark.unit
def test_another_http_exception_hides_its_detail(client: TestClient) -> None:
    response = client.get("/v1/teapot", headers=auth())

    body = assert_problem(response, 409, "request.rejected")
    assert body["detail"] == "The request was rejected."
    assert LEAKY_DETAIL not in response.text


@pytest.mark.unit
def test_an_api_error_from_a_route_is_a_problem_with_its_headers(client: TestClient) -> None:
    response = client.get("/v1/gone", headers=auth())

    body = assert_problem(response, 404, "request.not_found")
    assert body["detail"] == "That client does not exist."
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.unit
def test_every_response_carries_a_fresh_request_id(client: TestClient) -> None:
    ids = [
        client.get("/health").headers["x-request-id"],
        client.get("/v1/me", headers=auth()).headers["x-request-id"],
        client.get("/v1/me").headers["x-request-id"],
    ]

    assert len(set(ids)) == 3
    assert all(len(request_id) == 32 for request_id in ids)


@pytest.mark.unit
def test_an_incoming_request_id_is_ignored(client: TestClient) -> None:
    response = client.get("/health", headers={"X-Request-ID": "forged\nlevel=error"})

    assert response.headers["x-request-id"] != "forged\nlevel=error"


@pytest.mark.unit
def test_each_request_logs_one_line_with_its_status_and_path_only(client: TestClient) -> None:
    with structlog.testing.capture_logs() as logs:
        client.get("/health?token=abc")

    handled = [entry for entry in logs if entry["event"] == "request handled"]
    assert len(handled) == 1
    assert handled[0]["status"] == 200
    assert "token=abc" not in repr(logs)


@pytest.mark.unit
@pytest.mark.parametrize(
    ("loc", "location"),
    [
        (("body", "business", "name"), "body.business.name"),
        (("body", "pages", 0, "sections", 2, "heading"), "body.pages[0].sections[2].heading"),
        (("query", "limit"), "query.limit"),
        (("body",), "body"),
    ],
)
def test_field_locations_use_the_site_file_form(loc: tuple[int | str, ...], location: str) -> None:
    assert field_location(loc) == location


# --- the middleware itself ----------------------------------------------------------


async def run(app: object) -> tuple[list[Message], BaseException | None]:
    sent: list[Message] = []

    async def receive() -> Message:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: Message) -> None:
        sent.append(message)

    scope: Scope = {
        "type": "http",
        "method": "GET",
        "path": "/stream",
        "headers": [],
        "query_string": b"",
    }
    try:
        await RequestContextMiddleware(app)(scope, receive, send)  # type: ignore[arg-type]
    except RuntimeError as error:
        return sent, error
    return sent, None


@pytest.mark.unit
async def test_an_exception_after_the_response_started_is_logged_and_re_raised() -> None:
    async def half_sent(scope: Scope, receive: Receive, send: Send) -> None:
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"part", "more_body": True})
        raise RuntimeError("stream broke")

    with structlog.testing.capture_logs() as logs:
        sent, error = await run(half_sent)

    starts = [message for message in sent if message["type"] == "http.response.start"]
    assert len(starts) == 1
    assert isinstance(error, RuntimeError)
    logged = next(entry for entry in logs if entry["event"] == "unhandled exception")
    assert logged["response_started"] is True


@pytest.mark.unit
async def test_an_exception_before_the_response_started_gets_one_500_problem() -> None:
    async def broken(scope: Scope, receive: Receive, send: Send) -> None:
        raise RuntimeError("broke early")

    sent, error = await run(broken)

    starts = [message for message in sent if message["type"] == "http.response.start"]
    assert error is None
    assert len(starts) == 1
    assert starts[0]["status"] == 500
    assert b"x-request-id" in dict(starts[0]["headers"])


@pytest.mark.unit
def test_a_streamed_response_that_breaks_never_starts_a_second_response() -> None:
    app = build_app()

    @app.get("/stream")
    async def stream() -> StreamingResponse:
        async def chunks() -> AsyncIterator[bytes]:
            yield b"first"
            raise RuntimeError("stream broke")

        return StreamingResponse(chunks())

    with TestClient(app) as client, pytest.raises(RuntimeError, match="stream broke"):
        client.get("/stream")


def capture_with_context() -> structlog.testing.LogCapture:
    """Capture log entries with the bound request context merged in, as rendered."""
    capture = structlog.testing.LogCapture()
    structlog.configure(processors=[structlog.contextvars.merge_contextvars, capture])
    return capture


@pytest.mark.unit
def test_a_very_long_path_answers_404_and_is_cut_in_the_log(client: TestClient) -> None:
    path = "/" + "eyJ" * 20_000
    capture = capture_with_context()

    response = client.get(path)

    handled = next(e for e in capture.entries if e["event"] == "request handled")
    assert response.status_code == 404
    assert handled["path"] == path[:200]
    assert handled["path_length"] == 60_001


@pytest.mark.unit
def test_a_short_path_is_logged_whole_without_a_length(client: TestClient) -> None:
    capture = capture_with_context()

    client.get("/v1/nowhere")

    handled = next(e for e in capture.entries if e["event"] == "request handled")
    assert handled["path"] == "/v1/nowhere"
    assert "path_length" not in handled
