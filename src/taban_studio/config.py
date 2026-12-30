"""Typed application settings, loaded from the environment.

Settings are read once and cached. Never read `os.environ` directly elsewhere in
the codebase — add a field here instead so the value is typed, validated at
startup, and documented in `.env.example`.
"""

from __future__ import annotations

import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Final, Literal

from pydantic import Field, HttpUrl, SecretStr, field_validator, model_validator
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SecretsSettingsSource,
    SettingsConfigDict,
)

Environment = Literal["local", "test", "staging", "production"]

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "[::1]"})
"""Hosts `SUPABASE_URL` may reach over plain http: only the fake Supabase Auth serves keys there."""

PLAIN_HTTP_ENVIRONMENTS: frozenset[Environment] = frozenset({"local", "test"})
"""Environments where `SUPABASE_URL` may use plain http on loopback: where the fake runs."""

INTERNAL_HOST_PATTERN: Final = re.compile(r"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+internal$")
"""A service on the home server's private Docker networks, such as `db.taban.internal`.

`.internal` is reserved for private use and never delegated in public DNS, so
the name can't resolve to a host on the internet. The networks are marked
internal and the traffic never leaves the server, so it is plain: no TLS
(ADR 0023)."""

INTERNAL_ENVIRONMENTS: frozenset[Environment] = frozenset({"production"})
"""Environments where the database and Supabase Auth may be `.internal` names."""

SECRETS_DIR: Final = Path("/run/secrets")
"""Where Docker puts a container's secret files. A file named after a setting,
such as `database_password`, sets it. Read only when the folder exists."""

SQL_NAME_PATTERN: Final = r"^[a-z_][a-z0-9_]{0,62}$"
"""A database or role name: a plain lowercase SQL identifier."""

RETIRED: Final = {
    "TEAM_MEMBERS": (
        "TEAM_MEMBERS is no longer read: the team lives in the database. "
        "Add each member with `make team-add`, then delete TEAM_MEMBERS."
    ),
}
"""Settings that were removed, and what to do instead. Each one still set stops
the app at startup, so a value someone relies on is never silently ignored."""

REPOSITORY: Final = Path(__file__).resolve().parents[2]
"""The repository this code runs from: `src/taban_studio/config.py` is two folders down.

Build folders may never be inside it. In an installed copy (a container) it is
wherever the package is, which holds no `pyproject.toml`, and the check is moot."""

OWNER_PREFIX: Final = "DATABASE_OWNER_"
"""The owner role's settings live in `.env.owner`, read only by `OwnerSettings`."""


class _RetiredSource(PydanticBaseSettingsSource):
    """Reports a retired setting found in the environment.

    The `.env` file needs no help: an unknown name there already reaches
    validation, because `extra` is forbidden.
    """

    def get_field_value(self, field: object, field_name: str) -> tuple[object, str, bool]:
        return None, field_name, False

    def __call__(self) -> dict[str, object]:
        present = {name.upper() for name in os.environ}
        return {name.lower(): "set" for name in RETIRED if name in present}


def _secret_files(settings_cls: type[BaseSettings]) -> tuple[PydanticBaseSettingsSource, ...]:
    # Checked when the settings are read, not at import; and only an existing
    # folder is given, because pydantic-settings warns about a missing one.
    if SECRETS_DIR.is_dir():
        return (SecretsSettingsSource(settings_cls, secrets_dir=SECRETS_DIR),)
    return ()


def _is_internal(host: str | None) -> bool:
    return host is not None and INTERNAL_HOST_PATTERN.fullmatch(host) is not None


class Settings(BaseSettings):
    """Runtime configuration for the application.

    Values come from environment variables, falling back to a local `.env` file.
    Field names map to upper-case env vars, e.g. `log_level` -> `LOG_LEVEL`.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="forbid",
        frozen=True,
        # A rejected value is not repeated in the error: it may hold a credential.
        hide_input_in_errors=True,
    )

    environment: Environment = "local"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_json: bool = Field(
        default=False,
        description="Emit machine-readable JSON logs. Enable outside local dev.",
    )
    api_host: str = Field(
        default="127.0.0.1",
        description="Interface the API server binds to. Use 0.0.0.0 inside a container.",
    )
    api_port: int = Field(
        default=8000,
        ge=1,
        le=65535,
        description="TCP port the API server listens on.",
    )

    supabase_url: HttpUrl | None = Field(
        default=None,
        description=(
            "The Supabase project URL. Sign-in tokens are checked against the keys it "
            "publishes. Empty: every route but /health refuses."
        ),
    )
    auth_issuer: str = Field(
        default="",
        description="The `iss` a sign-in token must carry, e.g. https://<ref>.supabase.co/auth/v1.",
    )
    auth_audience: str = Field(
        default="",
        description="The `aud` a sign-in token must carry: `authenticated` for Supabase users.",
    )
    database_host: str = Field(
        default="127.0.0.1",
        description=(
            "The PostgreSQL server's address: loopback, or in production a name under "
            ".internal on the home server's private network."
        ),
    )
    database_port: int = Field(
        default=5432, ge=1, le=65535, description="The PostgreSQL server's port."
    )
    database_name: str = Field(
        default="taban_studio", pattern=SQL_NAME_PATTERN, description="The database's name."
    )
    database_user: str = Field(
        default="taban_app",
        pattern=SQL_NAME_PATTERN,
        description="The app role the API connects as: it may read and add rows, never delete.",
    )
    database_password: SecretStr = Field(
        default=SecretStr(""),
        description="The app role's password. Empty: every route but /health answers 503.",
    )

    build_dir: Path | None = Field(
        default=None,
        description=(
            "Where builds run and their outputs are kept: work/ and outputs/ inside it. "
            "Never inside the repository. Empty: builds answer 503."
        ),
    )
    build_timeout_seconds: int = Field(
        default=300, ge=10, le=3600, description="How long one build may run before it is stopped."
    )
    build_node_heap_mb: int = Field(
        default=1024,
        ge=256,
        le=8192,
        description="The largest JavaScript heap the builder's Node may use, in megabytes.",
    )
    build_lock_path: Path = Field(
        # One lock for every API on this machine, whichever checkout it runs from.
        default_factory=lambda: Path.home() / ".cache/taban-studio/build.lock",
        description="The lock file that lets one build at a time run on this machine.",
    )
    builder_dir: Path = Field(
        default=REPOSITORY / "web/apps/builder",
        description="The static site builder's folder, with its node_modules installed.",
    )
    media_dir: Path | None = Field(
        default=None,
        description=(
            "Where the files that site files' storage keys name are, until uploads (#34). "
            "Empty: no media file exists, so a publish build with media is refused."
        ),
    )

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Read the usual sources and any secret files, and report any retired setting."""
        del file_secret_settings  # Replaced: see `_secret_files`.
        return (
            init_settings,
            env_settings,
            dotenv_settings,
            *_secret_files(settings_cls),
            _RetiredSource(settings_cls),
        )

    @model_validator(mode="before")
    @classmethod
    def _nothing_retired_or_misplaced(cls, data: object) -> object:
        if isinstance(data, dict):
            for name, advice in RETIRED.items():
                if name.lower() in data:
                    raise ValueError(advice)
            if any(str(key).upper().startswith(OWNER_PREFIX) for key in data):
                raise ValueError(
                    "the owner role's settings belong in .env.owner, which the API never reads"
                )
        return data

    @field_validator("database_host")
    @classmethod
    def _database_on_loopback_or_internal(cls, host: str) -> str:
        # Nothing may cross a real network to reach the database: it is on
        # this computer, or on the home server's internal Docker network.
        if host not in LOOPBACK_HOSTS and not _is_internal(host):
            raise ValueError(
                "DATABASE_HOST must be a loopback address, such as 127.0.0.1, or on the "
                "home server a name under .internal, such as db.taban.internal"
            )
        return host

    @field_validator("supabase_url", "build_dir", "media_dir", mode="before")
    @classmethod
    def _empty_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("build_dir")
    @classmethod
    def _builds_outside_the_repository(cls, folder: Path | None) -> Path | None:
        # Outputs hold client content: never where git could pick them up.
        if folder is None:
            return None
        if not folder.is_absolute():
            raise ValueError("BUILD_DIR must be an absolute path")
        inside = folder.resolve().is_relative_to(REPOSITORY)
        if inside and (REPOSITORY / "pyproject.toml").is_file():
            raise ValueError(
                "BUILD_DIR must be outside the repository, such as "
                "~/.cache/taban-studio/builds/<checkout>"
            )
        return folder

    @field_validator("supabase_url")
    @classmethod
    def _url_is_bare(cls, url: HttpUrl | None) -> HttpUrl | None:
        # The keys path is appended to it, and httpx2 logs each URL it requests,
        # password included, so anything but the bare project URL is refused.
        if url is not None and (
            url.path not in (None, "/")
            or url.query is not None
            or url.fragment is not None
            or url.username is not None
            or url.password is not None
        ):
            raise ValueError(
                "SUPABASE_URL must be the bare project URL, such as https://<ref>.supabase.co, "
                "with no path, query, fragment, user name or password"
            )
        return url

    @model_validator(mode="after")
    def _auth_is_all_or_nothing(self) -> Settings:
        given = {
            "SUPABASE_URL": self.supabase_url is not None,
            "AUTH_ISSUER": bool(self.auth_issuer),
            "AUTH_AUDIENCE": bool(self.auth_audience),
        }
        if any(given.values()) and not all(given.values()):
            missing = ", ".join(name for name, present in given.items() if not present)
            raise ValueError(f"auth is partly configured; also set {missing}")
        url = self.supabase_url
        if url is not None and url.scheme != "https":
            if _is_internal(url.host):
                if self.environment not in INTERNAL_ENVIRONMENTS:
                    raise ValueError(
                        "SUPABASE_URL may use plain http to a name under .internal only in "
                        "production, on the home server"
                    )
            elif url.host not in LOOPBACK_HOSTS:
                raise ValueError(
                    "SUPABASE_URL must use https unless it is a loopback address, or on the "
                    "home server a name under .internal"
                )
            # Plain http on loopback is the fake Supabase Auth, whose accounts
            # have published passwords: a deployed API must never trust it.
            elif self.environment not in PLAIN_HTTP_ENVIRONMENTS:
                raise ValueError(
                    "SUPABASE_URL may use plain http on a loopback address only in the "
                    "local and test environments"
                )
        if _is_internal(self.database_host) and self.environment not in INTERNAL_ENVIRONMENTS:
            raise ValueError(
                "DATABASE_HOST may be a name under .internal only in production, on the home server"
            )
        return self

    @property
    def is_production(self) -> bool:
        """Whether the app is running in the production environment."""
        return self.environment == "production"

    @property
    def database_configured(self) -> bool:
        """Whether the API has a database. If not, every route but /health answers 503."""
        return bool(self.database_password.get_secret_value())

    @property
    def builds_configured(self) -> bool:
        """Whether the API may build sites. If not, the build routes answer 503."""
        return self.build_dir is not None and self.database_configured

    @property
    def auth_configured(self) -> bool:
        """Whether sign-in tokens can be checked. If not, every protected route refuses."""
        return self.supabase_url is not None


class OwnerSettings(BaseSettings):
    """The owner role's credentials, for migrations and setting up the local server.

    Read from the environment and from `.env.owner`, never from `.env`, and
    never by the API process: only `make db-migrate`, `make db-revision` and
    `scripts/local_postgres.py` load them. Variables carry the
    `DATABASE_OWNER_` prefix: `DATABASE_OWNER_USER`, `DATABASE_OWNER_PASSWORD`.
    """

    model_config = SettingsConfigDict(
        env_file=".env.owner",
        env_file_encoding="utf-8",
        env_prefix=OWNER_PREFIX,
        extra="forbid",
        frozen=True,
        hide_input_in_errors=True,
    )

    user: str = Field(
        default="taban_owner",
        pattern=SQL_NAME_PATTERN,
        description="The owner role: owns the taban schema and runs migrations.",
    )
    password: SecretStr = Field(description="The owner role's password.")

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Read the usual sources and any secret file, such as `database_owner_password`."""
        del file_secret_settings  # Replaced: see `_secret_files`.
        return (init_settings, env_settings, dotenv_settings, *_secret_files(settings_cls))


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the cached application settings.

    Returns:
        The process-wide `Settings` instance, constructed on first call.
    """
    return Settings()
