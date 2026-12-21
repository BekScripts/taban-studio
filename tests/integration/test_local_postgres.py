"""`scripts/local_postgres.py`: PostgreSQL 17 on 127.0.0.1 only, and leftovers cleaned up."""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest
from local_postgres import (
    PG_MAJOR,
    THROWAWAY_PREFIX,
    _alive,
    clean_leftovers,
    find_bin_dir,
    throwaway_server,
)

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]


def test_finds_postgresql_17() -> None:
    server = find_bin_dir() / "postgres"

    version = subprocess.run(  # noqa: S603 — the server binary just found
        [str(server), "--version"], capture_output=True, text=True, check=True
    ).stdout

    assert f" {PG_MAJOR}." in version


def test_a_throwaway_server_listens_on_127_0_0_1_only_with_no_unix_socket() -> None:
    with throwaway_server() as server, server.admin() as connection:
        listen = connection.execute("SHOW listen_addresses").fetchone()
        sockets = connection.execute("SHOW unix_socket_directories").fetchone()

    assert listen == ("127.0.0.1",)
    assert sockets == ("",)


def test_a_throwaway_server_leaves_nothing_behind() -> None:
    with throwaway_server() as server:
        folder = server.data_dir.parent
        pid = server.process.pid

    assert not folder.exists()
    assert not _alive(pid)


def _wait_until_gone(pid: int) -> bool:
    deadline = time.monotonic() + 15
    while _alive(pid) and time.monotonic() < deadline:
        time.sleep(0.1)
    return not _alive(pid)


def test_a_server_left_by_a_killed_run_is_stopped_and_deleted() -> None:
    script = (
        "import json, sys, time; sys.path.insert(0, 'scripts'); "
        "from local_postgres import throwaway_server\n"
        "with throwaway_server() as server:\n"
        "    print(json.dumps({'folder': str(server.data_dir.parent), "
        "'pid': server.process.pid}), flush=True)\n"
        "    time.sleep(600)\n"
    )
    run = subprocess.Popen(  # noqa: S603 — this interpreter, a fixed script
        [sys.executable, "-c", script], cwd=ROOT, stdout=subprocess.PIPE, text=True
    )
    assert run.stdout is not None
    started = json.loads(run.stdout.readline())
    folder, postmaster = Path(started["folder"]), int(started["pid"])
    run.send_signal(signal.SIGKILL)
    run.wait()
    run.stdout.close()
    assert _alive(postmaster), "the server should outlive a run killed with SIGKILL"

    removed = clean_leftovers()

    assert folder in removed
    assert not folder.exists()
    assert _wait_until_gone(postmaster)


def test_a_live_runs_server_is_left_alone() -> None:
    with throwaway_server() as server:
        removed = clean_leftovers()

        with server.admin() as connection:
            assert connection.execute("SELECT 1").fetchone() == (1,)
        assert server.data_dir.parent not in removed
        assert server.data_dir.exists()


def test_only_folders_with_the_prefix_are_touched(tmp_path: Path) -> None:
    other = tmp_path / "someone-elses-pg"
    (other / "data").mkdir(parents=True)
    (other / "data" / "postmaster.pid").write_text(f"{os.getpid()}\n")

    removed = clean_leftovers(tmp_path, grace_seconds=0)

    assert removed == []
    assert other.exists()


def test_a_leftover_never_signals_a_process_that_is_not_its_server(tmp_path: Path) -> None:
    bystander = subprocess.Popen(["sleep", "60"])  # noqa: S607 — sleep from PATH
    try:
        folder = tmp_path / f"{THROWAWAY_PREFIX}stale"
        (folder / "data").mkdir(parents=True)
        (folder / "owner.json").write_text(json.dumps({"pid": 1, "started": "never"}))
        (folder / "data" / "postmaster.pid").write_text(f"{bystander.pid}\n")

        removed = clean_leftovers(tmp_path)

        assert removed == [folder]
        assert bystander.poll() is None
    finally:
        bystander.kill()
        bystander.wait()
