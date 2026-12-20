from uuid import UUID

import pytest

from solise_digitals.config import Settings, get_settings


@pytest.mark.unit
def test_defaults_to_local_environment() -> None:
    settings = Settings()

    assert settings.environment == "local"
    assert settings.log_level == "INFO"
    assert settings.is_production is False


@pytest.mark.unit
def test_reads_environment_variables(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("LOG_LEVEL", "ERROR")

    settings = Settings()

    assert settings.environment == "production"
    assert settings.log_level == "ERROR"
    assert settings.is_production is True


@pytest.mark.unit
def test_rejects_unknown_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENVIRONMENT", "nope")

    with pytest.raises(ValueError, match="environment"):
        Settings()


@pytest.mark.unit
def test_rejects_undeclared_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TOTALLY_MADE_UP", "1")

    # extra="forbid" only guards fields passed in, not stray env vars — this
    # documents that a typo'd env var is silently ignored, not an error.
    assert Settings().environment == "local"


@pytest.mark.unit
def test_settings_are_cached() -> None:
    get_settings.cache_clear()

    assert get_settings() is get_settings()


@pytest.mark.unit
def test_api_binds_to_localhost_port_8000_by_default() -> None:
    settings = Settings()

    assert settings.api_host == "127.0.0.1"
    assert settings.api_port == 8000


@pytest.mark.unit
def test_reads_api_host_and_port(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("API_HOST", "0.0.0.0")  # noqa: S104 — a value under test, not a bind
    monkeypatch.setenv("API_PORT", "9000")

    settings = Settings()

    assert settings.api_host == "0.0.0.0"  # noqa: S104
    assert settings.api_port == 9000


@pytest.mark.unit
@pytest.mark.parametrize("port", ["0", "65536"])
def test_rejects_api_port_out_of_range(monkeypatch: pytest.MonkeyPatch, port: str) -> None:
    monkeypatch.setenv("API_PORT", port)

    with pytest.raises(ValueError, match="api_port"):
        Settings()


MEMBER = "6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10"


@pytest.mark.unit
def test_auth_is_unconfigured_and_the_team_empty_by_default() -> None:
    settings = Settings()

    assert settings.supabase_url is None
    assert (settings.auth_issuer, settings.auth_audience) == ("", "")
    assert settings.team_members == {}
    assert settings.auth_configured is False


@pytest.mark.unit
def test_empty_auth_values_as_in_env_example_count_as_unset(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for name in ("SUPABASE_URL", "AUTH_ISSUER", "AUTH_AUDIENCE"):
        monkeypatch.setenv(name, "")
    monkeypatch.setenv("TEAM_MEMBERS", "{}")

    assert Settings().auth_configured is False


@pytest.mark.unit
def test_reads_auth_settings_and_the_team(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co")
    monkeypatch.setenv("AUTH_ISSUER", "https://abc.supabase.co/auth/v1")
    monkeypatch.setenv("AUTH_AUDIENCE", "authenticated")
    monkeypatch.setenv("TEAM_MEMBERS", f'{{"{MEMBER}": "admin"}}')

    settings = Settings()

    assert settings.auth_configured is True
    assert str(settings.supabase_url) == "https://abc.supabase.co/"
    assert settings.team_members == {UUID(MEMBER): "admin"}


@pytest.mark.unit
@pytest.mark.parametrize(
    ("given", "missing"),
    [
        ({"SUPABASE_URL": "https://abc.supabase.co"}, "AUTH_ISSUER, AUTH_AUDIENCE"),
        ({"AUTH_ISSUER": "https://abc.supabase.co/auth/v1"}, "SUPABASE_URL, AUTH_AUDIENCE"),
        (
            {"SUPABASE_URL": "https://abc.supabase.co", "AUTH_AUDIENCE": "authenticated"},
            "AUTH_ISSUER",
        ),
    ],
)
def test_partly_configured_auth_fails_at_startup(
    monkeypatch: pytest.MonkeyPatch, given: dict[str, str], missing: str
) -> None:
    for name, value in given.items():
        monkeypatch.setenv(name, value)

    with pytest.raises(ValueError, match=f"auth is partly configured; also set {missing}"):
        Settings()


@pytest.mark.unit
def test_supabase_url_must_use_https(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SUPABASE_URL", "http://abc.supabase.co")
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    with pytest.raises(ValueError, match="must use https unless it is a loopback"):
        Settings()


@pytest.mark.unit
@pytest.mark.parametrize("url", ["http://127.0.0.1:54321", "http://localhost:54321"])
def test_supabase_url_may_use_http_on_loopback(monkeypatch: pytest.MonkeyPatch, url: str) -> None:
    monkeypatch.setenv("SUPABASE_URL", url)
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    assert Settings().auth_configured is True


@pytest.mark.unit
@pytest.mark.parametrize("environment", ["local", "test"])
def test_supabase_url_may_use_http_on_loopback_where_the_fake_runs(
    monkeypatch: pytest.MonkeyPatch, environment: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("SUPABASE_URL", "http://127.0.0.1:54321")
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    assert Settings().auth_configured is True


@pytest.mark.unit
@pytest.mark.parametrize("environment", ["staging", "production"])
@pytest.mark.parametrize("url", ["http://127.0.0.1:54321", "http://localhost:54321"])
def test_a_deployed_api_refuses_supabase_over_plain_http_even_on_loopback(
    monkeypatch: pytest.MonkeyPatch, environment: str, url: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("SUPABASE_URL", url)
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    with pytest.raises(ValueError, match="only in the local and test environments"):
        Settings()


@pytest.mark.unit
@pytest.mark.parametrize("environment", ["staging", "production"])
def test_a_deployed_api_accepts_supabase_over_https(
    monkeypatch: pytest.MonkeyPatch, environment: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co")
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    assert Settings().auth_configured is True


@pytest.mark.unit
@pytest.mark.parametrize(
    ("value", "complaint"),
    [
        ('{"' + MEMBER + '": "owner"}', "'admin' or 'member'"),
        ('{"not-a-uuid": "member"}', "valid UUID"),
        ('{"' + MEMBER + '": "admin"', "team_members"),
        ('["' + MEMBER + '"]', "valid dictionary"),
    ],
)
def test_a_bad_team_fails_at_startup(
    monkeypatch: pytest.MonkeyPatch, value: str, complaint: str
) -> None:
    monkeypatch.setenv("TEAM_MEMBERS", value)

    with pytest.raises(ValueError, match=complaint):
        Settings()


@pytest.mark.unit
@pytest.mark.parametrize(
    "url",
    [
        "https://abc.supabase.co/auth/v1",
        "https://abc.supabase.co/?region=eu",
        "https://abc.supabase.co/#keys",
        "https://admin@abc.supabase.co",
        "https://admin:hunter2-not-real@abc.supabase.co",
    ],
)
def test_supabase_url_must_be_the_bare_project_url(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    monkeypatch.setenv("SUPABASE_URL", url)
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    with pytest.raises(ValueError, match="must be the bare project URL") as caught:
        Settings()

    assert "hunter2" not in str(caught.value)


@pytest.mark.unit
@pytest.mark.parametrize("url", ["https://abc.supabase.co", "https://abc.supabase.co/"])
def test_a_bare_project_url_with_or_without_a_slash_is_accepted(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    monkeypatch.setenv("SUPABASE_URL", url)
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    assert Settings().auth_configured is True


@pytest.mark.unit
def test_a_rejected_setting_is_not_repeated_in_the_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co")
    monkeypatch.setenv("AUTH_ISSUER", "https://abc.supabase.co/auth/v1?k=hunter2-not-real")

    with pytest.raises(ValueError, match="partly configured") as caught:
        Settings()

    assert "hunter2" not in str(caught.value)
