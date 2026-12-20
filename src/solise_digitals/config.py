"""Typed application settings, loaded from the environment.

Settings are read once and cached. Never read `os.environ` directly elsewhere in
the codebase — add a field here instead so the value is typed, validated at
startup, and documented in `.env.example`.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import Field, HttpUrl, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from solise_domain import TeamRole  # noqa: TC001 — pydantic resolves the annotation at runtime

Environment = Literal["local", "test", "staging", "production"]

LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "[::1]"})
"""Hosts `SUPABASE_URL` may reach over plain http: only the fake Supabase Auth serves keys there."""

PLAIN_HTTP_ENVIRONMENTS: frozenset[Environment] = frozenset({"local", "test"})
"""Environments where `SUPABASE_URL` may use plain http on loopback: where the fake runs."""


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
    team_members: dict[UUID, TeamRole] = Field(
        default_factory=dict,
        description="The team until task 2.3: a JSON object of Supabase user id to role.",
    )

    @field_validator("supabase_url", mode="before")
    @classmethod
    def _empty_url_is_unset(cls, value: object) -> object:
        return None if value == "" else value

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
            if url.host not in LOOPBACK_HOSTS:
                raise ValueError("SUPABASE_URL must use https unless it is a loopback address")
            # Plain http on loopback is the fake Supabase Auth, whose accounts
            # have published passwords: a deployed API must never trust it.
            if self.environment not in PLAIN_HTTP_ENVIRONMENTS:
                raise ValueError(
                    "SUPABASE_URL may use plain http on a loopback address only in the "
                    "local and test environments"
                )
        return self

    @property
    def is_production(self) -> bool:
        """Whether the app is running in the production environment."""
        return self.environment == "production"

    @property
    def auth_configured(self) -> bool:
        """Whether sign-in tokens can be checked. If not, every protected route refuses."""
        return self.supabase_url is not None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the cached application settings.

    Returns:
        The process-wide `Settings` instance, constructed on first call.
    """
    return Settings()
