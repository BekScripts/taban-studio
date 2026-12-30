"""File storage on this machine: media copied out safely, and builds' folders."""

from __future__ import annotations

import asyncio
import errno
import hashlib
import os
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import uuid4

import pytest

from taban_data_access import FileBuildLock, LocalBuildOutputs, LocalMediaFiles
from taban_domain import OutputExistsError, output_hash

if TYPE_CHECKING:
    from collections.abc import Callable

pytestmark = pytest.mark.integration

KEY = "examples/fictional-falls/van.jpg"


@pytest.fixture
def media(tmp_path: Path) -> Path:
    """A media folder holding one file, and a secret file beside it, outside."""
    root = tmp_path / "media"
    (root / "examples/fictional-falls").mkdir(parents=True)
    (root / KEY).write_bytes(b"fictional van photo")
    (tmp_path / "outside").mkdir()
    (tmp_path / "outside/secret.jpg").write_bytes(b"not for any site")
    return root


@pytest.fixture
def target(tmp_path: Path) -> Path:
    """An empty folder to copy into."""
    folder = tmp_path / "work/media"
    folder.mkdir(parents=True)
    return folder


async def test_a_regular_file_is_copied_to_its_key(media: Path, target: Path) -> None:
    copied = await LocalMediaFiles(media).copy_into([KEY], target)

    assert (copied.missing, copied.refused) == (frozenset(), frozenset())
    assert (target / KEY).read_bytes() == b"fictional van photo"


async def test_a_file_is_linked_not_copied_on_the_same_filesystem(
    media: Path, target: Path
) -> None:
    await LocalMediaFiles(media).copy_into([KEY], target)

    assert (target / KEY).stat().st_ino == (media / KEY).stat().st_ino


async def test_a_file_is_copied_when_it_cannot_be_linked(
    media: Path, target: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def cross_device(*_: object, **__: object) -> None:
        raise OSError(errno.EXDEV, "cross-device link")

    monkeypatch.setattr(os, "link", cross_device)

    await LocalMediaFiles(media).copy_into([KEY], target)

    assert (target / KEY).read_bytes() == b"fictional van photo"
    assert (target / KEY).stat().st_ino != (media / KEY).stat().st_ino


async def test_a_key_with_no_file_is_missing(media: Path, target: Path) -> None:
    copied = await LocalMediaFiles(media).copy_into([KEY, "examples/gone.jpg"], target)

    assert copied.missing == {"examples/gone.jpg"}
    assert (target / KEY).exists()


@pytest.mark.parametrize("root", [None, Path("not-there")])
async def test_every_key_is_missing_with_no_media_folder(root: Path | None, target: Path) -> None:
    copied = await LocalMediaFiles(root).copy_into([KEY], target)

    assert (copied.missing, copied.refused) == ({KEY}, frozenset())


@pytest.mark.parametrize(
    "key",
    [
        "../outside/secret.jpg",
        "/etc/hosts",
        "examples\\van.jpg",
        "examples//van.jpg",
        "./van.jpg",
        "",
    ],
)
async def test_a_key_that_could_lead_out_is_refused(media: Path, target: Path, key: str) -> None:
    copied = await LocalMediaFiles(media).copy_into([key], target)

    assert copied.refused == {key}
    assert list(target.iterdir()) == []


@pytest.mark.parametrize(
    ("link", "points_to", "key"),
    [
        ("linked.jpg", "../outside/secret.jpg", "linked.jpg"),
        ("inside-link.jpg", KEY, "inside-link.jpg"),
        ("linked-folder", "../outside", "linked-folder/secret.jpg"),
        ("inside-folder", "examples", "inside-folder/fictional-falls/van.jpg"),
    ],
)
async def test_a_key_through_any_link_is_refused_even_in_the_key_format(
    media: Path, target: Path, link: str, points_to: str, key: str
) -> None:
    (media / link).symlink_to(points_to)

    copied = await LocalMediaFiles(media).copy_into([key], target)

    assert copied.refused == {key}
    assert list(target.iterdir()) == []


async def test_a_key_naming_a_folder_is_refused(media: Path, target: Path) -> None:
    copied = await LocalMediaFiles(media).copy_into(["examples/fictional-falls"], target)

    assert copied.refused == {"examples/fictional-falls"}


async def test_a_key_through_a_file_is_refused(media: Path, target: Path) -> None:
    copied = await LocalMediaFiles(media).copy_into([f"{KEY}/more.jpg"], target)

    assert copied.refused == {f"{KEY}/more.jpg"}


# Build folders


@pytest.fixture
def outputs(tmp_path: Path) -> LocalBuildOutputs:
    """Build folders under a fresh root."""
    return LocalBuildOutputs(tmp_path / "builds")


@pytest.fixture
def write_site() -> Callable[[Path], None]:
    """Write a small fictional site into a folder."""

    def write(folder: Path) -> None:
        (folder / "media").mkdir(parents=True)
        (folder / "index.html").write_text("<h1>Fictional Falls</h1>\n")
        (folder / "media/van-480.webp").write_bytes(b"\x00fictional")

    return write


async def test_a_workspace_is_empty_and_removed_after_the_block(
    outputs: LocalBuildOutputs,
) -> None:
    async with outputs.workspace(uuid4()) as folder:
        assert list(folder.iterdir()) == []
        (folder / "site.json").write_text("{}")

    assert not folder.exists()


async def test_a_workspace_is_removed_when_the_block_raises(outputs: LocalBuildOutputs) -> None:
    with pytest.raises(RuntimeError, match="the build broke"):
        async with outputs.workspace(uuid4()) as folder:
            (folder / ".out-a1b2c3").mkdir()
            raise RuntimeError("the build broke")

    assert not folder.exists()


async def test_a_workspace_starts_empty_even_after_a_stopped_process(
    outputs: LocalBuildOutputs, tmp_path: Path
) -> None:
    build_id = uuid4()
    leftover = tmp_path / "builds/work" / str(build_id)
    leftover.mkdir(parents=True)
    (leftover / "site.json").write_text("{}")

    async with outputs.workspace(build_id) as folder:
        assert list(folder.iterdir()) == []


async def test_a_kept_output_is_moved_hashed_and_listed(
    outputs: LocalBuildOutputs, write_site: Callable[[Path], None]
) -> None:
    build_id = uuid4()
    async with outputs.workspace(build_id) as folder:
        write_site(folder / "out")

        output = await outputs.keep(build_id, folder / "out")

        assert not (folder / "out").exists()

    kept = await outputs.path(build_id)
    assert kept is not None
    assert (kept / "index.html").read_text() == "<h1>Fictional Falls</h1>\n"
    assert output.hash == output_hash(
        [
            ("index.html", hashlib.sha256(b"<h1>Fictional Falls</h1>\n").hexdigest()),
            ("media/van-480.webp", hashlib.sha256(b"\x00fictional").hexdigest()),
        ]
    )
    assert (output.file_count, output.bytes) == (2, 25 + 10)
    assert await outputs.kept() == {build_id}


async def test_two_outputs_with_the_same_files_have_the_same_hash(
    outputs: LocalBuildOutputs, write_site: Callable[[Path], None]
) -> None:
    hashes = []
    for _ in range(2):
        build_id = uuid4()
        async with outputs.workspace(build_id) as folder:
            write_site(folder / "out")
            hashes.append((await outputs.keep(build_id, folder / "out")).hash)

    assert hashes[0] == hashes[1]


async def test_an_output_is_kept_once(
    outputs: LocalBuildOutputs, write_site: Callable[[Path], None]
) -> None:
    build_id = uuid4()
    async with outputs.workspace(build_id) as folder:
        write_site(folder / "out")
        await outputs.keep(build_id, folder / "out")
        write_site(folder / "again")

        with pytest.raises(OutputExistsError, match="already has an output"):
            await outputs.keep(build_id, folder / "again")


async def test_an_output_holding_a_link_is_refused_and_not_kept(
    outputs: LocalBuildOutputs, write_site: Callable[[Path], None], media: Path
) -> None:
    build_id = uuid4()
    async with outputs.workspace(build_id) as folder:
        write_site(folder / "out")
        (folder / "out/media/linked.jpg").symlink_to(media / KEY)

        with pytest.raises(OSError, match="something other than files"):
            await outputs.keep(build_id, folder / "out")

    assert await outputs.path(build_id) is None


async def test_an_empty_output_is_refused(outputs: LocalBuildOutputs) -> None:
    build_id = uuid4()
    async with outputs.workspace(build_id) as folder:
        (folder / "out").mkdir()

        with pytest.raises(OSError, match="holds no files"):
            await outputs.keep(build_id, folder / "out")


async def test_a_removed_output_is_gone_and_removing_again_is_harmless(
    outputs: LocalBuildOutputs, write_site: Callable[[Path], None]
) -> None:
    build_id = uuid4()
    async with outputs.workspace(build_id) as folder:
        write_site(folder / "out")
        await outputs.keep(build_id, folder / "out")

    await outputs.remove(build_id)
    await outputs.remove(build_id)

    assert (await outputs.path(build_id), await outputs.kept()) == (None, frozenset())


async def test_clearing_workspaces_removes_what_a_stopped_process_left(
    outputs: LocalBuildOutputs, tmp_path: Path
) -> None:
    leftover = tmp_path / "builds/work" / str(uuid4())
    leftover.mkdir(parents=True)

    await outputs.clear_workspaces()

    assert not leftover.exists()


async def test_nothing_is_kept_before_the_first_build(outputs: LocalBuildOutputs) -> None:
    assert await outputs.kept() == frozenset()


# The machine-wide build lock


async def test_a_second_holder_waits_until_the_first_lets_go(tmp_path: Path) -> None:
    path = tmp_path / "locks/build.lock"
    first, second = FileBuildLock(path, poll_seconds=0.01), FileBuildLock(path, poll_seconds=0.01)
    order: list[str] = []

    async def hold(lock: FileBuildLock, name: str, seconds: float) -> None:
        async with lock.hold():
            order.append(f"{name} in")
            await asyncio.sleep(seconds)
            order.append(f"{name} out")

    holder = asyncio.create_task(hold(first, "first", 0.2))
    await asyncio.sleep(0.05)
    await hold(second, "second", 0)
    await holder

    assert order == ["first in", "first out", "second in", "second out"]


async def test_a_cancelled_wait_never_holds_the_lock(tmp_path: Path) -> None:
    path = tmp_path / "build.lock"
    lock = FileBuildLock(path, poll_seconds=0.01)

    async with lock.hold():
        waiter = asyncio.create_task(FileBuildLock(path, poll_seconds=0.01).hold().__aenter__())
        await asyncio.sleep(0.05)
        waiter.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiter

    async with asyncio.timeout(1), FileBuildLock(path, poll_seconds=0.01).hold():
        pass
