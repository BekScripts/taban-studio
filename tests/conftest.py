"""Shared pytest fixtures for the root application test suite."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
import structlog

from solise_digitals.config import Settings

if TYPE_CHECKING:
    from pathlib import Path


def settings_env_vars() -> list[str]:
    """Return the environment variable names `Settings` reads.

    Derived from the model rather than kept by hand, so a newly added setting
    is isolated automatically and cannot leak in from the developer's shell.
    """
    prefix = str(Settings.model_config.get("env_prefix", ""))
    return [f"{prefix}{name}".upper() for name in Settings.model_fields]


@pytest.fixture(autouse=True)
def isolated_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Isolate every test from the developer's real environment.

    Moves to an empty working directory so no `.env` file is picked up, and
    clears every variable `Settings` reads. Tests that want a value set it
    explicitly with `monkeypatch.setenv`.
    """
    monkeypatch.chdir(tmp_path)
    for name in settings_env_vars():
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(autouse=True)
def reset_structlog() -> None:
    """Start every test from structlog's defaults.

    `configure_logging` turns on `cache_logger_on_first_use`, which pins a
    module's logger to the configuration of the first test that used it. The
    defaults never cache, so `capture_logs` sees every module's log lines.
    """
    structlog.reset_defaults()


@pytest.fixture
def settings() -> Settings:
    """Return settings pinned to the test environment."""
    return Settings(environment="test")
