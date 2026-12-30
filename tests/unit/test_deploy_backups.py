"""Backups: nothing that can't be restored is kept, and a failure is never silent."""

from __future__ import annotations

import json
import os
import subprocess
import urllib.error
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import pytest

import backups
import stack
from common import StackError, complaint

if TYPE_CHECKING:
    from pathlib import Path

DIGEST = "ab" * 32
NOW = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
GOOD_SETTINGS = "RESTIC_REPOSITORY=/repository\nRESTIC_PASSWORD=a=b=\n"


class FakeStack(stack.Stack):
    """A stack whose containers only write down what they were asked."""

    def __init__(self, config: Path) -> None:
        super().__init__(config, project="fake", tag="abc123")
        self.calls: list[tuple[str, ...]] = []
        self.fails: dict[str, int] = {}
        self.kept: list[dict[str, Any]] = []
        self.exists = False
        self.running = True
        self.tailnet_key = True

    def compose(self, *arguments: str, **options: Any) -> subprocess.CompletedProcess[str]:
        words = tuple(word for word in arguments if word not in ("run", "--rm", "--no-TTY"))
        self.calls.append(words)
        name = next((name for name in self.fails if name in " ".join(words)), None)
        code = self.fails[name] if name else 0
        output = ""
        if words[:2] == ("restic", "backup"):
            tags = next(w for w in words if w.startswith("--tag=")).removeprefix("--tag=")
            if code in (0, 3):  # restic keeps an incomplete snapshot too
                self.kept.append(entry(f"id{len(self.kept)}", tags=tags.split(",")))
        elif words[:2] == ("restic", "snapshots"):
            wanted = [w.removeprefix("--tag=") for w in words if w.startswith("--tag=")]
            output = json.dumps([s for s in self.kept if set(wanted) <= set(s["tags"])])
        elif words[:2] == ("restic", "forget") and not words[2].startswith("--"):
            self.kept = [s for s in self.kept if s["id"] != words[2]]
        if code and options.get("check", True):
            raise subprocess.CalledProcessError(code, ["docker"], output, "it broke")
        return subprocess.CompletedProcess(["docker"], code, output, "it broke" if code else "")

    def healthy(self, service: str) -> bool:
        return self.running

    def database_image(self) -> stack.DatabaseImage:
        return stack.DatabaseImage("17", DIGEST[:12])

    def database_exists(self) -> bool:
        return self.exists

    def require_secrets(self) -> None:
        """The secrets are there."""

    def require_tailnet_key(self) -> None:
        if not self.tailnet_key:
            raise StackError("there is no Tailscale auth key")

    def remove_volumes(self, *names: str) -> None:
        self.calls.append(("remove", *names))

    def did(self, *words: str) -> list[int]:
        """Say when something was asked for: the positions of the calls starting with it."""
        return [i for i, call in enumerate(self.calls) if call[: len(words)] == words]


def entry(id_: str, *, tags: list[str], time: str = "2026-12-29T03:31:07.123456789Z") -> Any:
    return {"id": id_, "time": time, "tags": tags}


@pytest.fixture
def server(tmp_path: Path) -> FakeStack:
    (tmp_path / "backup.env").write_text(GOOD_SETTINGS)
    return FakeStack(tmp_path)


# --- making one ----------------------------------------------------------------------


@pytest.mark.integration  # writes a file
def test_a_backup_is_checked_before_it_is_stored_and_the_copy_is_cleared(
    server: FakeStack,
) -> None:
    made = backups.Backups(server).backup()

    script = ("exec", "db", "/etc/taban/backup.sh")
    assert server.did(*script, "stage") < server.did("restic", "backup")
    assert server.did("restic", "backup") < server.did(*script, "clear")
    assert (made.tag("postgres"), made.tag("image")) == ("17", DIGEST[:12])
    assert made.tag("commit") == "abc123"


@pytest.mark.integration  # writes a file
def test_nothing_is_stored_when_the_copy_does_not_check_out(server: FakeStack) -> None:
    server.fails = {"backup.sh stage": 1}

    with pytest.raises(subprocess.CalledProcessError):
        backups.Backups(server).backup()

    assert server.did("restic", "backup") == []
    assert server.did("exec", "db", "/etc/taban/backup.sh", "clear")
    assert not backups.Backups(server).record.exists()


@pytest.mark.integration  # writes a file
@pytest.mark.parametrize("code", [1, 3])
def test_a_snapshot_restic_could_not_finish_is_removed(server: FakeStack, code: int) -> None:
    server.kept = [entry("earlier", tags=["run-0"])]
    server.fails = {"restic backup": code}

    with pytest.raises(StackError, match=rf"restic failed \({code}\)"):
        backups.Backups(server).backup()

    assert [found["id"] for found in server.kept] == ["earlier"]
    assert not backups.Backups(server).record.exists()


@pytest.mark.integration  # writes a file
def test_a_database_that_is_not_running_is_a_failure(server: FakeStack) -> None:
    server.running = False

    with pytest.raises(StackError, match="database isn't running"):
        backups.Backups(server).backup(wait=0)

    assert server.calls == []


@pytest.mark.integration  # reads a file
@pytest.mark.parametrize(
    ("content", "complaint"),
    [
        (None, r"copy \.env\.backup\.example"),
        ("RESTIC_REPOSITORY=/r\n", "set RESTIC_PASSWORD"),
        ("RESTIC_REPOSITORY=s3:x/y\nRESTIC_PASSWORD=p\n", "set AWS_ACCESS_KEY_ID, AWS_SECRET"),
        (
            "RESTIC_REPOSITORY=s3:x/bucket-name\nRESTIC_PASSWORD=p\n"
            "AWS_ACCESS_KEY_ID=a\nAWS_SECRET_ACCESS_KEY=s\n",
            "still the example",
        ),
    ],
)
def test_refuses_backup_settings_that_are_not_filled_in(
    tmp_path: Path, content: str | None, complaint: str
) -> None:
    if content is not None:
        (tmp_path / "backup.env").write_text(content)

    with pytest.raises(StackError, match=complaint):
        backups.Backups(FakeStack(tmp_path)).backup()


@pytest.mark.integration  # reads a file
def test_a_repository_that_does_not_open_is_never_created_over(server: FakeStack) -> None:
    server.fails = {"cat config": 12}  # a wrong password

    with pytest.raises(StackError, match="can't be opened"):
        backups.Backups(server).init()

    assert server.did("restic", "init") == []


# --- being told ----------------------------------------------------------------------


class Pings:
    """Stands in for healthchecks.io."""

    def __init__(self, *, down: bool = False) -> None:
        self.urls: list[str] = []
        self.down = down

    def __call__(self, url: str, *, timeout: float) -> Any:
        self.urls.append(url)
        if self.down:
            raise urllib.error.URLError("unreachable")
        return open("/dev/null")  # noqa: PTH123 — closed by the caller's `with`


@pytest.fixture
def pings(monkeypatch: pytest.MonkeyPatch) -> Pings:
    found = Pings()
    monkeypatch.setattr("backups.urllib.request.urlopen", found)
    monkeypatch.setattr("backups.time.sleep", lambda _: None)
    return found


@pytest.fixture
def told(server: FakeStack) -> FakeStack:
    (server.config / "server.env").write_text(
        "STUDIO_ORIGIN=https://taban.tailnet.example\nHEALTHCHECK_URL=https://ping.example/x\n"
    )
    return server


@pytest.mark.integration  # writes files
def test_a_good_backup_is_reported(told: FakeStack, pings: Pings) -> None:
    stack._back_up(told)

    assert pings.urls == ["https://ping.example/x"]


@pytest.mark.integration  # writes files
@pytest.mark.parametrize("error", ["backup.sh stage", "restic backup"])
def test_a_failed_backup_is_reported_and_still_fails(
    told: FakeStack, pings: Pings, error: str
) -> None:
    told.fails = {error: 1}

    with pytest.raises((StackError, subprocess.CalledProcessError)):
        stack._back_up(told)

    assert pings.urls == ["https://ping.example/x/fail"]


@pytest.mark.integration  # writes files
def test_the_weekly_check_reports_only_a_failure(told: FakeStack, pings: Pings) -> None:
    stack._check_backups(told)
    told.fails = {"restic check": 1}

    with pytest.raises(subprocess.CalledProcessError):
        stack._check_backups(told)

    assert pings.urls == ["https://ping.example/x/fail"]


@pytest.mark.unit
def test_a_backup_does_not_fail_because_the_ping_does(
    pings: Pings, capsys: pytest.CaptureFixture[str]
) -> None:
    pings.down = True

    backups.ping("https://ping.example/x", ok=True)

    assert len(pings.urls) == 3
    assert "can't be reached" in capsys.readouterr().out


@pytest.mark.unit
def test_the_ping_address_must_be_https() -> None:
    with pytest.raises(StackError, match="must start with https"):
        backups.healthcheck_url({"HEALTHCHECK_URL": "http://ping.example/x"})


@pytest.mark.integration  # writes a file
@pytest.mark.parametrize(
    ("hours", "fresh", "line"),
    [(5, True, "01234567, 5 hours ago"), (27, False, "01234567, 27 hours ago: TOO OLD")],
)
def test_says_how_old_the_last_backup_is(
    server: FakeStack, hours: int, fresh: bool, line: str
) -> None:
    made = (NOW - timedelta(hours=hours)).isoformat()
    backups.Backups(server).record.write_text(json.dumps({"id": "0123456789", "time": made}))

    assert backups.Backups(server).state(now=NOW) == (fresh, line)


@pytest.mark.integration  # reads a file
def test_a_server_set_up_for_backups_with_none_is_not_well(server: FakeStack) -> None:
    assert backups.Backups(server).state() == (False, "never")

    backups.Backups(server).settings_file.unlink()

    assert backups.Backups(server).state() == (True, "not set up")


# --- restoring one -------------------------------------------------------------------


@pytest.fixture
def filled(server: FakeStack) -> FakeStack:
    server.exists = True
    server.kept = [entry("aaaa1111", tags=["postgres-17", f"image-{DIGEST[:12]}", "commit-c"])]
    return server


@pytest.mark.integration  # writes files
def test_a_restore_backs_up_what_it_replaces_first(filled: FakeStack) -> None:
    backups.Backups(filled).restore("latest", confirm=lambda _: True)

    assert filled.did("restic", "backup") < filled.did("remove", *backups.REPLACED)
    assert filled.did("remove", *backups.REPLACED) < filled.did("restore", "restore")
    assert filled.calls[filled.did("restore", "restore")[0]][2] == "aaaa1111:/snapshot"
    assert len(filled.kept) == 2


@pytest.mark.integration  # reads files
def test_a_restore_that_starts_everything_needs_the_tailnet_key_before_it_changes_anything(
    filled: FakeStack,
) -> None:
    filled.tailnet_key = False

    with pytest.raises(StackError, match="Tailscale auth key"):
        backups.Backups(filled).restore("latest", confirm=lambda _: True)

    assert filled.calls == []


@pytest.mark.integration  # writes files
def test_a_restored_copy_that_never_joins_the_tailnet_needs_no_tailnet_key(
    filled: FakeStack,
) -> None:
    filled.tailnet_key = False

    backups.Backups(filled).restore("latest", confirm=lambda _: True, services=backups.COPIED)

    assert filled.did("restore", "restore")
    assert "tailscale" not in backups.COPIED


@pytest.mark.integration  # reads files
def test_a_restore_that_is_not_confirmed_changes_nothing(filled: FakeStack) -> None:
    with pytest.raises(StackError, match="nothing was changed"):
        backups.Backups(filled).restore("latest", confirm=lambda _: False)

    assert filled.did("remove") == filled.did("down") == filled.did("restore") == []


@pytest.mark.integration  # reads files
def test_a_restore_stops_if_what_it_replaces_cannot_be_backed_up(filled: FakeStack) -> None:
    filled.fails = {"backup.sh stage": 1}

    with pytest.raises(subprocess.CalledProcessError):
        backups.Backups(filled).restore("latest", confirm=lambda _: True)

    assert filled.did("remove") == filled.did("restore") == []


@pytest.mark.integration  # reads files
def test_a_backup_of_another_major_version_is_refused(filled: FakeStack) -> None:
    filled.kept = [entry("aaaa1111", tags=["postgres-16", "commit-old"])]

    with pytest.raises(StackError, match=r"PostgreSQL 16.*check out commit old"):
        backups.Backups(filled).restore("latest", confirm=lambda _: True)

    assert filled.did("remove") == []


@pytest.mark.integration  # reads files
def test_finds_a_backup_by_the_start_of_its_id(filled: FakeStack) -> None:
    filled.kept += [entry("aaaa2222", tags=[]), entry("bbbb", tags=[])]
    found = backups.Backups(filled)

    assert found.find("bb").id == "bbbb"
    with pytest.raises(StackError, match="2 backups have an id starting with aaaa"):
        found.find("aaaa")
    with pytest.raises(StackError, match="0 backups"):
        found.find("cc")


@pytest.mark.unit
def test_the_servers_own_data_can_never_be_discarded(tmp_path: Path) -> None:
    with pytest.raises(StackError, match="only for throwaway projects"):
        stack.Stack(tmp_path, stack.PROJECT, tag="t").discard()


@pytest.mark.unit
def test_reads_the_database_image_and_refuses_one_not_pinned() -> None:
    found = stack.DatabaseImage.parse(f"supabase/postgres:17.6.1.136@sha256:{DIGEST}")

    assert found == stack.DatabaseImage("17", DIGEST[:12])
    with pytest.raises(StackError, match="not pinned"):
        stack.DatabaseImage.parse("supabase/postgres:17.6.1.136")


@pytest.mark.unit
def test_a_complaint_leaves_out_composes_progress() -> None:
    said = " Container taban-db-1  Running\n Network taban_backup  Created\nFatal: wrong password\n"

    assert complaint(subprocess.CalledProcessError(1, "docker", stderr=said)) == (
        "Fatal: wrong password"
    )
    assert complaint(subprocess.CalledProcessError(1, "docker")) == ""


@pytest.mark.integration  # changes the process's file mask, and puts it back
def test_an_updates_files_stay_readable_under_a_strict_mask(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    made = tmp_path / "from-git"
    monkeypatch.setattr(stack.Stack, "migrate", lambda _: made.touch(), raising=False)
    before = os.umask(0o077)
    try:
        stack.main(["--config", str(tmp_path), "--project", "fake", "migrate"])
    finally:
        os.umask(before)

    assert made.stat().st_mode & 0o777 == 0o644
