"""The test API's settings come from the test stack alone, never the developer's own.

`make studio-local` and the web side's tests run `scripts/serve_test_api.py`
on a machine whose `.env` may hold a real Supabase project and team. None of
it may reach the API that trusts the fake Supabase Auth.
"""

from pathlib import Path

import pytest
from serve_test_api import StackDatabase, stack_settings

PROJECT_URL = "http://127.0.0.1:54321"
ISSUER = f"{PROJECT_URL}/auth/v1"
DATABASE = StackDatabase(54329, "taban_app", "stack-password-for-the-test")

REAL_LOOKING_DOTENV = """\
ENVIRONMENT=production
LOG_LEVEL=DEBUG
LOG_JSON=true
API_HOST=0.0.0.0
API_PORT=9999
SUPABASE_URL=https://real-project.supabase.co
AUTH_ISSUER=https://real-project.supabase.co/auth/v1
AUTH_AUDIENCE=someone-else
DATABASE_HOST=localhost
DATABASE_PORT=5432
DATABASE_USER=postgres
DATABASE_PASSWORD=a-real-looking-password
NOT_A_SETTING=a file that is opened at all fails on this line
"""


@pytest.mark.integration
def test_stack_settings_ignore_a_dotenv_file_and_the_shell_even_the_database(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clean = stack_settings(PROJECT_URL, ISSUER, 8123, DATABASE)
    Path(".env").write_text(REAL_LOOKING_DOTENV, encoding="utf-8")
    monkeypatch.setenv("LOG_LEVEL", "ERROR")
    monkeypatch.setenv("API_HOST", "0.0.0.0")  # noqa: S104 — the value that must not win
    monkeypatch.setenv("SUPABASE_URL", "https://real-project.supabase.co")
    monkeypatch.setenv("DATABASE_USER", "postgres")
    monkeypatch.setenv("DATABASE_PASSWORD", "a-real-looking-password")
    monkeypatch.setenv("TEAM_MEMBERS", '{"11111111-2222-3333-4444-555555555555": "admin"}')

    polluted = stack_settings(PROJECT_URL, ISSUER, 8123, DATABASE)

    assert polluted == clean


@pytest.mark.integration
def test_stack_settings_trust_only_the_fake_and_the_throwaway_database() -> None:
    settings = stack_settings(PROJECT_URL, ISSUER, 8123, DATABASE)

    assert settings.environment == "test"
    assert settings.api_host == "127.0.0.1"
    assert str(settings.supabase_url).rstrip("/") == PROJECT_URL
    assert settings.auth_issuer == ISSUER
    assert (settings.database_host, settings.database_port, settings.database_user) == (
        "127.0.0.1",
        54329,
        "taban_app",
    )
    assert settings.database_password.get_secret_value() == DATABASE.password


@pytest.mark.integration
def test_the_stack_database_never_shows_its_password() -> None:
    assert DATABASE.password not in repr(DATABASE)
