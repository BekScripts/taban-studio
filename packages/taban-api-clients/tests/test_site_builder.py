"""Running the static site builder as a program: results, limits and what reaches the log."""

import asyncio
import json
import os
import shutil
import sys
from pathlib import Path

import pytest

from taban_api_clients import NodeSiteBuilder
from taban_domain import LOG_LIMIT, BuilderRun, StandIn

FAKE = Path(__file__).with_name("fake_builder.py")


def builder(
    behaviour: str, *, timeout_seconds: float = 300, kill_grace_seconds: float = 5
) -> NodeSiteBuilder:
    """A builder that runs the stand-in program with the given behaviour."""
    return NodeSiteBuilder(
        builder_dir=FAKE.parent,
        node=Path("node"),
        search_path=[Path("/usr/bin"), Path("/bin")],
        home=Path.home(),
        timeout_seconds=timeout_seconds,
        kill_grace_seconds=kill_grace_seconds,
        program=[sys.executable, str(FAKE), behaviour],
    )


@pytest.fixture
def run(tmp_path: Path) -> BuilderRun:
    """A preview run in a fresh work folder."""
    work = tmp_path / "work"
    (work / "media").mkdir(parents=True)
    (work / "site.json").write_text("{}")
    return BuilderRun(work_dir=work, mode="preview", base_url=None, year=2026, stand_ins=True)


def _gone(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


async def _all_gone(pids: list[int]) -> bool:
    # A killed process may take a moment to be reaped by whoever started it.
    for _ in range(50):
        if all(_gone(pid) for pid in pids):
            return True
        await asyncio.sleep(0.1)
    return False


@pytest.mark.integration
async def test_a_finished_build_is_built_with_its_stand_ins(run: BuilderRun) -> None:
    result = await builder("built").build(run)

    assert (result.status, result.exit_code, result.reasons) == ("built", 0, ())
    assert result.stand_ins == (StandIn(media="van-photo", storage_key="clients/a/van.jpg"),)
    assert (run.out_dir / "index.html").exists()


@pytest.mark.integration
async def test_a_finished_preview_keeps_its_notes_with_paths_hidden(run: BuilderRun) -> None:
    result = await builder("built-with-notes").build(run)

    assert (result.status, result.exit_code) == ("built", 0)
    assert [(reason.code, reason.location) for reason in result.reasons] == [
        ("link.broken", "pages[0]")
    ]
    assert result.reasons[0].message == (
        'The address "#quote" on / leads nowhere (<work>/site.json)'
    )


@pytest.mark.integration
async def test_the_log_names_the_work_folder_without_its_path(run: BuilderRun) -> None:
    result = await builder("built").build(run)

    assert "out build-site: wrote 1 files to <work>/out\n" in result.log
    assert str(run.work_dir) not in result.log


@pytest.mark.integration
async def test_a_refusal_keeps_the_builders_reasons_with_paths_hidden(run: BuilderRun) -> None:
    result = await builder("refused").build(run)

    assert (result.status, result.exit_code) == ("refused", 1)
    assert [(reason.code, reason.location) for reason in result.reasons] == [
        ("placeholder", "business.phone")
    ]
    assert result.reasons[0].message == (
        "Cannot publish: business.phone is a placeholder (<work>/site.json)"
    )
    assert "err build-site: Cannot publish" in result.log


@pytest.mark.integration
@pytest.mark.parametrize(
    ("behaviour", "status"),
    [
        ("invalid", "invalid"),
        ("error", "crashed"),
        ("built-but-failed", "crashed"),
        ("no-report", "crashed"),
        ("crash", "crashed"),
    ],
)
async def test_each_way_the_builder_ends_has_its_status(
    run: BuilderRun, behaviour: str, status: str
) -> None:
    result = await builder(behaviour).build(run)

    assert result.status == status


@pytest.mark.integration
async def test_a_crash_keeps_the_traceback_in_the_log(run: BuilderRun) -> None:
    result = await builder("crash").build(run)

    assert "err RuntimeError: the builder fell over" in result.log
    assert "The builder left no readable report." in result.log


@pytest.mark.integration
async def test_a_builder_that_cannot_start_has_crashed(run: BuilderRun) -> None:
    missing = NodeSiteBuilder(
        builder_dir=FAKE.parent,
        node=Path("node"),
        search_path=[],
        home=Path.home(),
        program=[str(FAKE.with_name("no-such-program"))],
    )

    result = await missing.build(run)

    assert (result.status, result.exit_code) == ("crashed", None)
    assert "could not be started" in result.log


@pytest.mark.integration
async def test_nothing_from_this_processs_environment_reaches_the_builder(
    run: BuilderRun, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_PASSWORD", "never-for-the-builder")

    result = await builder("environment").build(run)

    printed = json.loads(result.log.splitlines()[0].removeprefix("out "))
    assert "never-for-the-builder" not in result.log
    assert set(printed) <= {
        "PATH",
        "HOME",
        "LANG",
        "TZ",
        "NO_COLOR",
        "VIPS_CONCURRENCY",
        "UV_THREADPOOL_SIZE",
        "LC_CTYPE",
        "__CF_USER_TEXT_ENCODING",
    }
    assert printed["PATH"] == os.pathsep.join(["/usr/bin", "/bin"])


@pytest.mark.integration
async def test_the_log_keeps_its_head_and_tail_within_the_limit(run: BuilderRun) -> None:
    result = await builder("flood").build(run)

    assert len(result.log) <= LOG_LIMIT
    assert result.log.startswith("out line 00000 ")
    assert "characters cut" in result.log
    assert result.log.endswith("out the last line\n")


@pytest.mark.slow
async def test_a_build_past_its_limit_is_stopped_with_everything_it_started(
    run: BuilderRun,
) -> None:
    result = await builder("hang", timeout_seconds=1).build(run)

    assert (result.status, result.exit_code) == ("timed_out", None)
    assert "past its 1-second limit" in result.log
    pids = [int(pid) for pid in (run.work_dir / "pids").read_text().split()]
    assert await _all_gone(pids)


@pytest.mark.slow
async def test_a_build_that_ignores_sigterm_is_killed(run: BuilderRun) -> None:
    result = await builder("hang-ignoring-term", timeout_seconds=1, kill_grace_seconds=0.5).build(
        run
    )

    assert result.status == "timed_out"
    pids = [int(pid) for pid in (run.work_dir / "pids").read_text().split()]
    assert await _all_gone(pids)


@pytest.mark.slow
async def test_a_cancelled_build_stops_everything_it_started(run: BuilderRun) -> None:
    task = asyncio.create_task(builder("hang").build(run))
    pids_file = run.work_dir / "pids"
    for _ in range(100):
        if pids_file.exists() and pids_file.read_text():
            break
        await asyncio.sleep(0.05)

    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task
    pids = [int(pid) for pid in pids_file.read_text().split()]
    assert await _all_gone(pids)


@pytest.mark.unit
def test_a_publish_run_passes_its_address_and_no_preview_options(tmp_path: Path) -> None:
    run = BuilderRun(
        work_dir=tmp_path, mode="publish", base_url="https://fictional-falls.example", year=2026
    )

    arguments = builder("built").arguments(run)

    assert arguments == [
        *("--site", str(tmp_path / "site.json")),
        *("--media", str(tmp_path / "media")),
        *("--out", str(tmp_path / "out")),
        *("--year", "2026"),
        *("--report", str(tmp_path / "report.json")),
        *("--base-url", "https://fictional-falls.example"),
    ]


@pytest.mark.unit
def test_a_preview_run_with_stand_ins_asks_for_both(run: BuilderRun) -> None:
    arguments = builder("built").arguments(run)

    assert arguments[-2:] == ["--preview", "--stand-ins"]
    assert "--base-url" not in arguments


@pytest.mark.unit
def test_a_preview_link_run_says_so(tmp_path: Path) -> None:
    run = BuilderRun(work_dir=tmp_path, mode="preview", base_url=None, year=2026, preview_link=True)

    assert builder("built").arguments(run)[-2:] == ["--preview", "--preview-link"]


@pytest.mark.unit
def test_node_runs_the_builder_with_its_loader_and_heap_limit(run: BuilderRun) -> None:
    node = NodeSiteBuilder(
        builder_dir=Path("web/apps/builder"),
        node=Path("/opt/node/bin/node"),
        search_path=[Path("/opt/node/bin")],
        home=Path.home(),
        heap_mb=768,
    )

    command = node.command(run)

    assert command[:5] == [
        "/opt/node/bin/node",
        "--max-old-space-size=768",
        "--import",
        "@taban/sections/jsx-loader",
        "src/cli.ts",
    ]
    assert command[5:] == node.arguments(run)


# The real builder: Node, the JSX loader, and its Python validation through uv.

ROOT = Path(__file__).resolve().parents[3]


def real_builder() -> NodeSiteBuilder:
    """The builder as the API runs it, finding Node and uv where this machine has them."""
    node, uv = shutil.which("node"), shutil.which("uv")
    assert node is not None, "Node is needed: run make setup"
    assert uv is not None, "uv is needed: run make setup"
    return NodeSiteBuilder(
        builder_dir=ROOT / "web/apps/builder",
        node=Path(node),
        search_path=sorted({Path(node).parent, Path(uv).parent}),
        home=Path.home(),
        timeout_seconds=120,
    )


@pytest.mark.slow
async def test_the_real_builder_builds_a_preview_in_its_work_folder(tmp_path: Path) -> None:
    work = tmp_path / "work"
    (work / "media").mkdir(parents=True)
    shutil.copyfile(ROOT / "contracts/examples/valid/minimal.json", work / "site.json")
    run = BuilderRun(work_dir=work, mode="preview", base_url=None, year=2026)

    result = await real_builder().build(run)

    assert (result.status, result.exit_code, result.reasons) == ("built", 0, ()), result.log
    assert (run.out_dir / "index.html").exists()
    assert str(work) not in result.log


@pytest.mark.slow
async def test_the_real_builder_refuses_a_placeholder_in_a_publish_build(tmp_path: Path) -> None:
    work = tmp_path / "work"
    (work / "media").mkdir(parents=True)
    shutil.copyfile(ROOT / "contracts/examples/valid/full.json", work / "site.json")
    run = BuilderRun(
        work_dir=work, mode="publish", base_url="https://fictional-falls.example", year=2026
    )

    result = await real_builder().build(run)

    assert result.status == "refused", result.log
    assert [(reason.code, reason.location) for reason in result.reasons] == [
        ("placeholder", "business.service_areas[2]")
    ]
    assert not run.out_dir.exists()
