"""Shared pytest fixtures for the root application test suite."""

from __future__ import annotations

import logging
import os
from typing import TYPE_CHECKING

import pytest
import structlog

from taban_studio.config import OWNER_PREFIX, RETIRED, OwnerSettings, Settings

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path


def settings_env_vars() -> list[str]:
    """Return the environment variable names the settings read or refuse.

    Derived from the models rather than kept by hand, so a newly added setting
    is isolated automatically and cannot leak in from the developer's shell.
    The retired names are included: one left in a shell would stop every test.
    """
    prefix = str(Settings.model_config.get("env_prefix", ""))
    names = [f"{prefix}{name}".upper() for name in Settings.model_fields]
    names += [f"{OWNER_PREFIX}{name}".upper() for name in OwnerSettings.model_fields]
    return [*names, *RETIRED]


@pytest.fixture(autouse=True)
def isolated_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Isolate every test from the developer's real environment.

    Moves to an empty working directory so no `.env` file is picked up, and
    clears every variable `Settings` reads. Tests that want a value set it
    explicitly with `monkeypatch.setenv`.

    Git's own variables go too. A hook sets `GIT_DIR` in a worktree, and with it
    a test's `git init` would act on this repository instead of its own.
    """
    monkeypatch.chdir(tmp_path)
    for name in [*settings_env_vars(), *(name for name in os.environ if name.startswith("GIT_"))]:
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
def restore_root_logging() -> Iterator[None]:
    """Put the root logger's handlers and level back after a test that configures logging.

    A test that calls `configure_logging` should also call
    `structlog.configure(cache_logger_on_first_use=False)` straight after: a
    cached module logger stays pinned to that test's output for the rest of
    the run, and later tests' captured logs come back empty.
    """
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)


@pytest.fixture
def settings() -> Settings:
    """Return settings pinned to the test environment."""
    return Settings(environment="test")
