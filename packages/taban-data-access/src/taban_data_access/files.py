"""File storage on this machine: the media files builds read, and builds' work and output folders.

Both are plain folders. Nothing here decides what to build or keep: the build
service does. Blocking file work runs in a worker thread, so the event loop
keeps serving requests while a large folder is copied, hashed or removed.
"""

from __future__ import annotations

import asyncio
import errno
import fcntl
import hashlib
import os
import shutil
import stat
from contextlib import asynccontextmanager
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from taban_domain import BuildOutput, MediaCopy, OutputExistsError, output_hash

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Collection

_CHUNK = 1024 * 1024


def _key_parts(key: str) -> tuple[str, ...] | None:
    """The folders and file name a storage key names, or None if it could lead anywhere else."""
    if not key or "\\" in key or "\0" in key:
        return None
    path = PurePosixPath(key)
    if path.is_absolute() or any(part in ("", ".", "..") for part in key.split("/")):
        return None
    return path.parts


def _link_or_copy(source: Path, target: Path) -> None:
    """Hard-link `source` to `target`, or copy it when they are on different filesystems."""
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(source, target)
    except OSError as error:
        if error.errno not in (errno.EXDEV, errno.EPERM, errno.EMLINK, errno.ENOTSUP):
            raise
        shutil.copyfile(source, target, follow_symlinks=False)


class LocalMediaFiles:
    """Media files in a folder on this machine, read by storage key.

    Only a regular file inside the folder is ever copied out. A key is refused
    when any part of its path is a link (even one that leads back inside), when
    it names a folder or anything but a regular file, or when it resolves
    outside the folder, even if the key itself has the storage key format.

    Args:
        root: The folder storage keys are read from. Missing or None means no
            file exists yet: every key is missing.
    """

    def __init__(self, root: Path | None) -> None:
        self._root = root

    async def copy_into(self, keys: Collection[str], folder: Path) -> MediaCopy:
        """Copy each key's file to `folder / key`; return the keys missing or refused."""
        return await asyncio.to_thread(self._copy_into, sorted(set(keys)), folder)

    def _copy_into(self, keys: list[str], folder: Path) -> MediaCopy:
        missing: set[str] = set()
        refused: set[str] = set()
        root = self._real_root()
        for key in keys:
            parts = _key_parts(key)
            if parts is None:
                refused.add(key)
                continue
            if root is None:
                missing.add(key)
                continue
            match self._source(root, parts):
                case "missing":
                    missing.add(key)
                case "refused":
                    refused.add(key)
                case Path() as source:
                    _link_or_copy(source, folder.joinpath(*parts))
        return MediaCopy(missing=frozenset(missing), refused=frozenset(refused))

    def _real_root(self) -> Path | None:
        if self._root is None:
            return None
        try:
            root = self._root.resolve(strict=True)
        except FileNotFoundError:
            return None
        return root if root.is_dir() else None

    @staticmethod
    def _source(root: Path, parts: tuple[str, ...]) -> Path | Literal["missing", "refused"]:
        """The regular file the key names under `root`, or why there is none."""
        path = root
        for index, part in enumerate(parts):
            path = path / part
            try:
                mode = path.lstat().st_mode
            except FileNotFoundError:
                return "missing"
            except NotADirectoryError:
                return "refused"
            last = index == len(parts) - 1
            if stat.S_ISLNK(mode):
                return "refused"
            if not last and not stat.S_ISDIR(mode):
                return "refused"
            if last and not stat.S_ISREG(mode):
                return "refused"
        # With no link on the way, the path cannot lead out; checked anyway.
        if not path.resolve(strict=True).is_relative_to(root):
            return "refused"
        return path


def _hash_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        while chunk := file.read(_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


def _describe(folder: Path) -> BuildOutput:
    """Hash every file in an output folder, refusing anything but folders and regular files."""
    files: list[tuple[str, str]] = []
    total = 0
    for directory, folders, names in os.walk(folder, followlinks=False):
        here = Path(directory)
        for name in [*folders, *names]:
            mode = (here / name).lstat().st_mode
            if stat.S_ISLNK(mode) or not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                raise OSError(errno.EINVAL, "the output holds something other than files")
        for name in names:
            path = here / name
            files.append((path.relative_to(folder).as_posix(), _hash_file(path)))
            total += path.stat().st_size
    if not files:
        raise OSError(errno.ENOENT, "the output holds no files")
    return BuildOutput(hash=output_hash(files), file_count=len(files), bytes=total)


class LocalBuildOutputs:
    """Builds' work folders and kept outputs, in a folder on this machine.

    `<root>/work/<build id>/` is a build's work folder while it runs;
    `<root>/outputs/<build id>/` is its kept output. Both sit on one
    filesystem, so keeping an output is a rename.

    Args:
        root: The folder that holds both. Created when first needed. It must
            not be inside the repository: the settings refuse that.
    """

    def __init__(self, root: Path) -> None:
        self._work = root / "work"
        self._outputs = root / "outputs"

    @asynccontextmanager
    async def workspace(self, build_id: UUID) -> AsyncIterator[Path]:
        """Make an empty work folder for a build, and remove it when the block ends."""
        folder = self._work / str(build_id)
        await asyncio.to_thread(shutil.rmtree, folder, ignore_errors=True)
        await asyncio.to_thread(folder.mkdir, parents=True)
        try:
            yield folder
        finally:
            await asyncio.to_thread(shutil.rmtree, folder, ignore_errors=True)

    async def keep(self, build_id: UUID, folder: Path) -> BuildOutput:
        """Move a finished output folder into the store, and describe it.

        Raises:
            OutputExistsError: The build already has an output.
            OSError: The folder holds a link or no file, or could not be moved.
        """
        target = self._outputs / str(build_id)
        if await asyncio.to_thread(target.exists):
            raise OutputExistsError("the build already has an output")
        output = await asyncio.to_thread(_describe, folder)
        await asyncio.to_thread(self._outputs.mkdir, parents=True, exist_ok=True)
        await asyncio.to_thread(folder.rename, target)
        return output

    async def path(self, build_id: UUID) -> Path | None:
        """Return the build's kept output folder, or None if there is none."""
        target = self._outputs / str(build_id)
        return target if await asyncio.to_thread(target.is_dir) else None

    async def describe(self, build_id: UUID) -> BuildOutput | None:
        """Read the build's kept output again and describe it, or return None if there is none.

        Raises:
            OSError: The folder can't be read, or holds a link or no file.
        """
        target = await self.path(build_id)
        return None if target is None else await asyncio.to_thread(_describe, target)

    async def kept(self) -> frozenset[UUID]:
        """Return the id of every build whose output is kept."""
        return await asyncio.to_thread(self._kept)

    def _kept(self) -> frozenset[UUID]:
        try:
            names = [entry.name for entry in os.scandir(self._outputs) if entry.is_dir()]
        except FileNotFoundError:
            return frozenset()
        ids: set[UUID] = set()
        for name in names:
            try:
                ids.add(UUID(name))
            except ValueError:
                continue
        return frozenset(ids)

    async def remove(self, build_id: UUID) -> None:
        """Delete a build's kept output. Nothing happens if there is none."""
        await asyncio.to_thread(shutil.rmtree, self._outputs / str(build_id), ignore_errors=True)

    async def clear_workspaces(self) -> None:
        """Remove every work folder: those a stopped process left behind."""
        await asyncio.to_thread(shutil.rmtree, self._work, ignore_errors=True)


class FileBuildLock:
    """One build at a time on this machine: an exclusive `flock` on a file.

    Every process that builds, in any worktree, uses the same file, so two
    APIs on one Mac still build one after the other. The lock is the file's
    open description: it is released when the block ends, or when the
    process dies, so a crash never leaves it held.

    Args:
        path: The lock file. Created, with its folder, when first needed.
        poll_seconds: How often a waiting build tries again.
    """

    def __init__(self, path: Path, *, poll_seconds: float = 0.5) -> None:
        self._path = path
        self._poll = poll_seconds

    @asynccontextmanager
    async def hold(self) -> AsyncIterator[None]:
        """Wait until no other build holds the lock, and hold it until the block ends."""
        await asyncio.to_thread(self._path.parent.mkdir, parents=True, exist_ok=True)
        descriptor = os.open(self._path, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            while True:
                try:
                    fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    await asyncio.sleep(self._poll)
            yield
        finally:
            os.close(descriptor)
