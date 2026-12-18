import logging
import time
from collections.abc import Iterator

import pytest
import structlog
from fastapi.testclient import TestClient

from auth_kit import STRANGER_ID, FakeKeySource, Issuer, auth_app, bearer
from solise_digitals.config import Settings
from solise_digitals.logging import configure_logging, redact_tokens


@pytest.mark.unit
def test_configures_console_renderer_by_default() -> None:
    configure_logging(Settings())

    processors = structlog.get_config()["processors"]

    assert isinstance(processors[-1], structlog.dev.ConsoleRenderer)


@pytest.mark.unit
def test_configures_json_renderer_when_requested() -> None:
    configure_logging(Settings(log_json=True))

    processors = structlog.get_config()["processors"]

    assert isinstance(processors[-1], structlog.processors.JSONRenderer)


@pytest.mark.unit
def test_applies_the_configured_level() -> None:
    configure_logging(Settings(log_level="ERROR"))

    assert logging.getLogger().level == logging.ERROR


@pytest.mark.unit
def test_emits_structured_output(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging(Settings(log_json=True))

    structlog.get_logger(__name__).info("thing happened", widget_id=7)

    captured = capsys.readouterr().out
    assert '"event": "thing happened"' in captured
    assert '"widget_id": 7' in captured


@pytest.mark.unit
@pytest.mark.parametrize("log_json", [True, False])
def test_tracebacks_are_plain_in_both_modes(log_json: bool) -> None:
    configure_logging(Settings(log_json=log_json))

    processors = structlog.get_config()["processors"]

    assert structlog.processors.format_exc_info in processors
    assert (
        processors.index(redact_tokens)
        == processors.index(structlog.processors.format_exc_info) + 1
    )
    if not log_json:
        assert processors[-1].exception_formatter is structlog.dev.plain_traceback


@pytest.mark.unit
def test_redacts_anything_shaped_like_a_token() -> None:
    token = Issuer().token()
    entry: dict[str, object] = {
        "event": f"saw {token}",
        "nested": {"header": f"Bearer {token}", "list": [token, 3]},
        "count": 3,
    }

    redacted = redact_tokens(None, "info", entry)

    assert token not in repr(redacted)
    assert redacted["event"] == "saw [redacted token]"
    assert redacted["nested"] == {
        "header": "Bearer [redacted token]",
        "list": ["[redacted token]", 3],
    }
    assert redacted["count"] == 3


class ExplodingTeam:
    """A team directory that fails, quoting the token, after the token is in scope."""

    def __init__(self, token: str) -> None:
        self.token = token

    async def role_of(self, user_id: object) -> None:
        held_token = self.token  # a local a rich traceback would print
        raise RuntimeError(f"lookup failed for {held_token}")


@pytest.fixture
def restore_root_logging() -> Iterator[None]:
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)


@pytest.mark.unit
@pytest.mark.usefixtures("restore_root_logging")
@pytest.mark.parametrize("log_json", [True, False])
def test_tokens_never_reach_the_logs(log_json: bool, capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging(Settings(log_json=log_json, log_level="DEBUG"))
    # Keep configure_logging's processors but not its logger cache, which would pin
    # module loggers to this test's captured output.
    structlog.configure(cache_logger_on_first_use=False)
    issuer = Issuer()
    valid = issuer.token()
    tokens = [
        valid,
        issuer.token(lifetime=-60),
        issuer.token(claims={"aud": "anon"}),
        issuer.token(headers={"kid": "key-9"}),
        issuer.token(signing_key=Issuer().private_key),
        issuer.token(sub=STRANGER_ID),
        "not.a.token",
    ]
    with TestClient(auth_app(FakeKeySource(issuer.key_set()))) as client:
        for token in tokens:
            client.get("/v1/me", headers=bearer(token))
    exploding = auth_app(FakeKeySource(issuer.key_set()), team=ExplodingTeam(valid))
    with TestClient(exploding) as client:
        crashed = client.get("/v1/me", headers=bearer(valid))

    output = "".join(capsys.readouterr())

    assert crashed.status_code == 500
    assert output.count("request refused") == len(tokens) - 1
    assert "unhandled exception" in output
    assert "lookup failed for [redacted token]" in output
    for token in tokens:
        assert token not in output


@pytest.mark.unit
def test_redacting_a_long_run_of_token_prefixes_takes_linear_time() -> None:
    run = "/" + "eyJ" * 20_000

    began = time.perf_counter()
    redact_tokens(None, "info", {"path": run})
    elapsed = time.perf_counter() - began

    assert elapsed < 0.2


@pytest.mark.unit
@pytest.mark.parametrize("before", [" ", '"', "=", "(", "/"])
def test_redacts_a_token_after_a_separator(before: str) -> None:
    token = Issuer().token()

    redacted = redact_tokens(None, "info", {"event": f"x{before}{token}"})

    assert redacted["event"] == f"x{before}[redacted token]"


@pytest.mark.unit
def test_redacts_a_token_at_the_start_of_the_text() -> None:
    token = Issuer().token()

    assert redact_tokens(None, "info", {"event": token})["event"] == "[redacted token]"
