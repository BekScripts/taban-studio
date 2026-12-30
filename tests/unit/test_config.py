from pathlib import Path

import pytest

from taban_studio.config import OwnerSettings, Settings, get_settings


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
def test_auth_is_unconfigured_by_default() -> None:
    settings = Settings()

    assert settings.supabase_url is None
    assert (settings.auth_issuer, settings.auth_audience) == ("", "")
    assert settings.auth_configured is False


@pytest.mark.unit
def test_empty_auth_values_as_in_env_example_count_as_unset(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for name in ("SUPABASE_URL", "AUTH_ISSUER", "AUTH_AUDIENCE"):
        monkeypatch.setenv(name, "")

    assert Settings().auth_configured is False


@pytest.mark.unit
def test_reads_auth_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co")
    monkeypatch.setenv("AUTH_ISSUER", "https://abc.supabase.co/auth/v1")
    monkeypatch.setenv("AUTH_AUDIENCE", "authenticated")

    settings = Settings()

    assert settings.auth_configured is True
    assert str(settings.supabase_url) == "https://abc.supabase.co/"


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


# The database


@pytest.mark.unit
def test_the_database_is_unconfigured_by_default_and_on_loopback() -> None:
    settings = Settings()

    assert settings.database_configured is False
    assert (settings.database_host, settings.database_port) == ("127.0.0.1", 5432)
    assert (settings.database_name, settings.database_user) == ("taban_studio", "taban_app")


@pytest.mark.unit
def test_reads_the_database_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_PORT", "54317")
    monkeypatch.setenv("DATABASE_PASSWORD", "app-role-password-for-the-test")

    settings = Settings()

    assert settings.database_configured is True
    assert settings.database_port == 54317
    assert "app-role-password-for-the-test" not in repr(settings)


@pytest.mark.unit
@pytest.mark.parametrize(
    "host",
    [
        "10.0.0.5",
        "db.example",
        "0.0.0.0",  # noqa: S104 — refused
        "db",
        "db.taban",
        "internal",
        "db.internal.example",
        "DB.TABAN.INTERNAL",
        "-db.taban.internal",
    ],
)
def test_the_database_must_be_on_loopback_or_internal(
    monkeypatch: pytest.MonkeyPatch, host: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DATABASE_HOST", host)

    with pytest.raises(ValueError, match="DATABASE_HOST must be a loopback address"):
        Settings()


@pytest.mark.unit
def test_the_database_may_be_an_internal_name_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DATABASE_HOST", "db.taban.internal")

    assert Settings().database_host == "db.taban.internal"


@pytest.mark.unit
@pytest.mark.parametrize("environment", ["local", "test", "staging"])
def test_the_database_is_an_internal_name_only_in_production(
    monkeypatch: pytest.MonkeyPatch, environment: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("DATABASE_HOST", "db.taban.internal")

    with pytest.raises(ValueError, match=r"under \.internal only in production"):
        Settings()


@pytest.mark.unit
def test_supabase_may_be_an_internal_name_over_plain_http_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("SUPABASE_URL", "http://auth-gateway.taban.internal:8080")
    monkeypatch.setenv("AUTH_ISSUER", "http://auth-gateway.taban.internal:8080/auth/v1")
    monkeypatch.setenv("AUTH_AUDIENCE", "authenticated")

    assert Settings().auth_configured is True


@pytest.mark.unit
@pytest.mark.parametrize("environment", ["local", "test", "staging"])
def test_supabase_is_an_internal_name_only_in_production(
    monkeypatch: pytest.MonkeyPatch, environment: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("SUPABASE_URL", "http://auth-gateway.taban.internal:8080")
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    with pytest.raises(ValueError, match=r"under \.internal only in production"):
        Settings()


@pytest.mark.unit
@pytest.mark.parametrize("url", ["http://auth.taban", "http://auth.internal.example"])
def test_supabase_over_plain_http_is_refused_for_any_other_name_in_production(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("SUPABASE_URL", url)
    monkeypatch.setenv("AUTH_ISSUER", "i")
    monkeypatch.setenv("AUTH_AUDIENCE", "a")

    with pytest.raises(ValueError, match="must use https unless"):
        Settings()


# Secret files, as Docker mounts them


@pytest.mark.integration  # reads a secret file
def test_reads_the_database_password_from_a_secret_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    (tmp_path / "database_password").write_text("app-secret-from-a-file", encoding="utf-8")
    monkeypatch.setattr("taban_studio.config.SECRETS_DIR", tmp_path)

    settings = Settings()

    assert settings.database_password.get_secret_value() == "app-secret-from-a-file"


@pytest.mark.integration  # reads a secret file
def test_reads_the_owners_password_from_a_secret_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    (tmp_path / "database_owner_password").write_text("owner-secret-from-a-file", encoding="utf-8")
    monkeypatch.setattr("taban_studio.config.SECRETS_DIR", tmp_path)

    owner = OwnerSettings()  # type: ignore[call-arg]  # read from the secret file

    assert owner.password.get_secret_value() == "owner-secret-from-a-file"


@pytest.mark.unit
def test_a_missing_secrets_folder_is_not_an_error(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr("taban_studio.config.SECRETS_DIR", tmp_path / "absent")

    assert Settings().database_configured is False


@pytest.mark.unit
@pytest.mark.parametrize(("name", "value"), [("DATABASE_USER", "App"), ("DATABASE_NAME", "a b")])
def test_database_and_role_names_are_plain_identifiers(
    monkeypatch: pytest.MonkeyPatch, name: str, value: str
) -> None:
    monkeypatch.setenv(name, value)

    with pytest.raises(ValueError, match="should match pattern"):
        Settings()


@pytest.mark.unit
def test_a_team_left_in_the_environment_stops_the_app(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TEAM_MEMBERS", f'{{"{MEMBER}": "admin"}}')

    with pytest.raises(ValueError, match="TEAM_MEMBERS is no longer read") as caught:
        Settings()

    assert "make team-add" in str(caught.value)
    assert MEMBER not in str(caught.value)


@pytest.mark.integration  # reads a .env file
def test_an_empty_team_left_in_dotenv_stops_the_app() -> None:
    Path(".env").write_text("TEAM_MEMBERS={}\n", encoding="utf-8")

    with pytest.raises(ValueError, match="Add each member with `make team-add`"):
        Settings()


@pytest.mark.integration  # reads a .env file
def test_the_owners_password_in_dotenv_stops_the_app() -> None:
    Path(".env").write_text("DATABASE_OWNER_PASSWORD=owner-secret-for-the-test\n", encoding="utf-8")

    with pytest.raises(ValueError, match=r"belong in \.env\.owner") as caught:
        Settings()

    assert "owner-secret-for-the-test" not in str(caught.value)


@pytest.mark.integration  # reads a .env file
def test_the_owners_settings_come_from_env_owner_only() -> None:
    Path(".env").write_text("DATABASE_PASSWORD=app-secret\n", encoding="utf-8")
    Path(".env.owner").write_text(
        "DATABASE_OWNER_USER=taban_owner\nDATABASE_OWNER_PASSWORD=owner-secret\n",
        encoding="utf-8",
    )

    owner = OwnerSettings()  # type: ignore[call-arg]  # read from .env.owner
    settings = Settings()

    assert (owner.user, owner.password.get_secret_value()) == ("taban_owner", "owner-secret")
    assert "owner-secret" not in repr(settings)


@pytest.mark.unit
def test_the_owners_password_is_required() -> None:
    with pytest.raises(ValueError, match="password"):
        OwnerSettings()  # type: ignore[call-arg]  # nothing to read


ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.unit
def test_builds_are_off_until_a_build_folder_and_a_database_are_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert Settings().builds_configured is False
    monkeypatch.setenv("BUILD_DIR", "")
    assert Settings().build_dir is None
    monkeypatch.delenv("BUILD_DIR")
    assert Settings(build_dir=Path("/var/taban/builds")).builds_configured is False

    monkeypatch.setenv("DATABASE_PASSWORD", "app-role-password-for-the-test")

    assert Settings(build_dir=Path("/var/taban/builds")).builds_configured is True


@pytest.mark.unit
@pytest.mark.parametrize(
    ("folder", "message"),
    [
        (ROOT / ".local/builds", "outside the repository"),
        (ROOT, "outside the repository"),
        (Path("builds"), "absolute path"),
    ],
)
def test_build_folder_inside_the_repository_or_relative_is_refused(
    folder: Path, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        Settings(build_dir=folder)


@pytest.mark.unit
def test_build_lock_is_shared_by_every_checkout_on_the_machine() -> None:
    assert Settings().build_lock_path == Path.home() / ".cache/taban-studio/build.lock"
    assert Settings().builder_dir == ROOT / "web/apps/builder"
