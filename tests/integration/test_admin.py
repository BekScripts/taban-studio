"""`taban-studio-admin`: migrate, and add, remove and list team members."""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

import pytest
from local_postgres import drop_database, ensure_database

from taban_studio.admin import main

if TYPE_CHECKING:
    from collections.abc import Iterator

    from postgres_fixtures import Database, RunPostgres
    from taban_data_access import DatabaseConfig

# Every command configures logging: put the root logger back afterwards.
pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("restore_root_logging")]

USER = uuid4()


def _use(monkeypatch: pytest.MonkeyPatch, app: DatabaseConfig) -> None:
    monkeypatch.setenv("DATABASE_HOST", app.host)
    monkeypatch.setenv("DATABASE_PORT", str(app.port))
    monkeypatch.setenv("DATABASE_NAME", app.name)
    monkeypatch.setenv("DATABASE_USER", app.user)
    monkeypatch.setenv("DATABASE_PASSWORD", app.password)


@pytest.fixture
def on_test_database(monkeypatch: pytest.MonkeyPatch, database: Database) -> Database:
    _use(monkeypatch, database.app)
    return database


@pytest.fixture
def empty_database(monkeypatch: pytest.MonkeyPatch, postgres: RunPostgres) -> Iterator[str]:
    name = f"admin_{uuid4().hex[:12]}"
    ensure_database(postgres.server, name, owner=postgres.owner.name, app=postgres.app.name)
    _use(monkeypatch, postgres.server.config(name, postgres.app))
    try:
        yield name
    finally:
        drop_database(postgres.server, name)


def test_migrate_brings_an_empty_database_up_to_date_as_the_owner(
    empty_database: str, postgres: RunPostgres, capsys: pytest.CaptureFixture[str]
) -> None:
    Path(".env.owner").write_text(
        f"DATABASE_OWNER_USER={postgres.owner.name}\n"
        f"DATABASE_OWNER_PASSWORD={postgres.owner.password}\n",
        encoding="utf-8",
    )

    code = main(["migrate"])

    assert (code, capsys.readouterr().out) == (0, "The database has every migration.\n")


def test_migrate_needs_only_the_owners_password_from_a_secret_file(
    empty_database: str,
    postgres: RunPostgres,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    (secrets / "database_owner_password").write_text(postgres.owner.password, encoding="utf-8")
    monkeypatch.setattr("taban_studio.config.SECRETS_DIR", secrets)
    monkeypatch.setenv("DATABASE_OWNER_USER", postgres.owner.name)
    monkeypatch.delenv("DATABASE_PASSWORD")

    code = main(["migrate"])

    assert (code, capsys.readouterr().out) == (0, "The database has every migration.\n")


def test_migrate_needs_the_owners_password(
    empty_database: str, capsys: pytest.CaptureFixture[str]
) -> None:
    code = main(["migrate"])

    assert code == 1
    assert "DATABASE_OWNER_PASSWORD in .env.owner" in capsys.readouterr().err


def test_team_commands_refuse_a_database_missing_migrations(
    empty_database: str, capsys: pytest.CaptureFixture[str]
) -> None:
    code = main(["team", "list"])

    assert code == 1
    assert "run make db-migrate" in capsys.readouterr().err


def test_add_list_and_remove_a_member(
    on_test_database: Database, capsys: pytest.CaptureFixture[str]
) -> None:
    added = main(["team", "add", str(USER), "Ops@Taban.Example", "--role", "admin"])
    listed = main(["team", "list"])
    removed = main(["team", "remove", str(USER)])
    after = main(["team", "list"])

    out = capsys.readouterr().out
    assert (added, listed, removed, after) == (0, 0, 0, 0)
    assert f"{USER} is on the team as admin." in out
    assert f"{USER}  admin   ops@taban.example" in out
    assert out.endswith("0 on the team.\n")


def test_removing_someone_not_on_the_team_fails(
    on_test_database: Database, capsys: pytest.CaptureFixture[str]
) -> None:
    code = main(["team", "remove", str(USER)])

    assert code == 1
    assert "is not on the team" in capsys.readouterr().err


def test_a_bad_email_is_refused(
    on_test_database: Database, capsys: pytest.CaptureFixture[str]
) -> None:
    code = main(["team", "add", str(USER), "not-an-address"])

    assert code == 1
    assert "not an email address" in capsys.readouterr().err


def test_a_user_id_must_be_a_uuid(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as caught:
        main(["team", "add", "someone", "ops@taban.example"])

    assert caught.value.code == 2


def test_without_a_database_password_nothing_runs(capsys: pytest.CaptureFixture[str]) -> None:
    code = main(["team", "list"])

    assert code == 2
    assert "set DATABASE_PASSWORD in .env" in capsys.readouterr().err


def test_an_unreachable_database_is_said_plainly(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("DATABASE_PORT", "1")
    monkeypatch.setenv("DATABASE_PASSWORD", "not-a-real-password")

    code = main(["team", "list"])

    err = capsys.readouterr().err
    assert code == 1
    assert "can't be reached" in err
    assert "not-a-real-password" not in err
