"""Building a site: the interfaces a build needs, and the rules that need no I/O.

A build runs in a work folder of its own, laid out as `BuilderRun` says. The
build service writes the site file there, has `MediaFiles` copy the media in,
runs a `SiteBuilder`, and hands a finished output folder to `BuildOutputs`.
`taban-data-access` and `taban-api-clients` implement the interfaces.
"""

import hashlib
from collections.abc import Collection, Iterable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal, Protocol
from uuid import UUID

from taban_domain.records.builds import BuildMode, BuildOutput, BuildReason

BuilderStatus = Literal["built", "refused", "invalid", "crashed", "timed_out"]
"""How the builder ended.

- `built`: it wrote the output folder.
- `refused`: the site is not ready (a placeholder or a broken link in a
  publish build, a missing media file).
- `invalid`: it stopped on its input: an option, the site file, a media file
  that is not what the site file says.
- `crashed`: it failed in a way it did not expect, or left no report.
- `timed_out`: it ran past its time limit and was stopped.
"""


@dataclass(frozen=True)
class BuilderRun:
    """One run of the builder, in a work folder of its own.

    Everything the run reads and writes is inside `work_dir`, at the paths
    below, so nothing about the machine's other folders reaches the builder,
    and its log can name the folder without saying where it is.

    Attributes:
        work_dir: The run's folder. It holds `site_file` and `media_dir` before
            the run; `out_dir` and `report_file` must not exist yet.
        mode: Publish or preview.
        base_url: The site's address; None only in a preview.
        year: The footer's copyright year.
        stand_ins: Draw a stand-in for each missing media file. Preview only.
        preview_link: Build for a preview link: the banner, the robots meta tag
            and the `_headers` file. Preview only.
    """

    work_dir: Path
    mode: BuildMode
    base_url: str | None
    year: int
    stand_ins: bool = False
    preview_link: bool = False

    @property
    def site_file(self) -> Path:
        """The site file to build, as JSON."""
        return self.work_dir / "site.json"

    @property
    def media_dir(self) -> Path:
        """The folder the site file's storage keys are read from."""
        return self.work_dir / "media"

    @property
    def out_dir(self) -> Path:
        """The folder the builder writes the site into."""
        return self.work_dir / "out"

    @property
    def report_file(self) -> Path:
        """The builder's report of what happened, as JSON."""
        return self.work_dir / "report.json"


@dataclass(frozen=True)
class StandIn:
    """A media file the builder drew as a stand-in, because it was not there.

    Attributes:
        media: The media id.
        storage_key: The storage key that named no file.
    """

    media: str
    storage_key: str


@dataclass(frozen=True)
class BuilderResult:
    """What one run of the builder did.

    Attributes:
        status: How it ended.
        reasons: Why it stopped. When it built, its notes: in a preview,
            each broken link (`link.broken`) that would refuse a publish
            build; otherwise empty.
        stand_ins: The media files it stood in for.
        exit_code: Its exit code; None when it was killed.
        log: What it printed, cut to `LOG_LIMIT` characters, with the work
            folder's path replaced by `<work>`. It may quote the site file:
            store it, never log it.
        started_at: When it started.
    """

    status: BuilderStatus
    reasons: tuple[BuildReason, ...]
    stand_ins: tuple[StandIn, ...]
    exit_code: int | None
    log: str
    started_at: datetime


class SiteBuilder(Protocol):
    """Runs the static site builder."""

    async def build(self, run: BuilderRun) -> BuilderResult:
        """Build the site in `run.work_dir`, and say how it went.

        Every way the builder can end is a `BuilderResult`, not an exception:
        a refusal, a crash, a time-out.

        Args:
            run: What to build, and where.

        Returns:
            How the run ended. When `status` is `built`, `run.out_dir` holds
            the site.
        """
        ...


@dataclass(frozen=True)
class MediaCopy:
    """What `MediaFiles.copy_into` could not copy.

    Attributes:
        missing: Keys that name no file.
        refused: Keys that name something other than a regular file inside
            the media storage: a link, a folder, or a path that leads out.
    """

    missing: frozenset[str]
    refused: frozenset[str]


class MediaFiles(Protocol):
    """Where the files that site files' storage keys name are kept."""

    async def copy_into(self, keys: Collection[str], folder: Path) -> MediaCopy:
        """Copy each key's file to `folder / key`, creating the folders it needs.

        Only a regular file inside the media storage is copied. A key that
        leads anywhere else is refused, even when it has the storage key
        format.

        Args:
            keys: Storage keys, in the site file's format.
            folder: An empty folder to copy into.

        Returns:
            The keys that were missing or refused; every other key is copied.
        """
        ...


class BuildOutputs(Protocol):
    """Where builds run, and where their finished output folders are kept."""

    def workspace(self, build_id: UUID) -> AbstractAsyncContextManager[Path]:
        """Make an empty work folder for a build, and remove it when the block ends.

        It is removed whatever happens in the block, and whatever the
        builder left in it.
        """
        ...

    async def keep(self, build_id: UUID, folder: Path) -> BuildOutput:
        """Move a finished output folder into the store, and describe it.

        Args:
            build_id: The build it belongs to.
            folder: The output folder, inside the build's work folder.

        Returns:
            Its hash (see `output_hash`), file count and size.

        Raises:
            OutputExistsError: The build already has an output.
            OSError: The folder could not be read or moved.
        """
        ...

    async def path(self, build_id: UUID) -> Path | None:
        """Return the build's kept output folder, or None if there is none."""
        ...

    async def describe(self, build_id: UUID) -> BuildOutput | None:
        """Read the build's kept output again and describe it as it is now.

        Returns:
            Its hash, file count and size, or None if there is no output.

        Raises:
            OSError: The folder can't be read, or holds a link or no file.
        """
        ...

    async def kept(self) -> frozenset[UUID]:
        """Return the id of every build whose output is kept."""
        ...

    async def remove(self, build_id: UUID) -> None:
        """Delete a build's kept output. Nothing happens if there is none."""
        ...

    async def clear_workspaces(self) -> None:
        """Remove every work folder: those a stopped process left behind."""
        ...


class BuildLock(Protocol):
    """Lets one build at a time run on this machine, whichever process asks."""

    def hold(self) -> AbstractAsyncContextManager[None]:
        """Wait until no other build runs, and hold the lock until the block ends.

        Waiting can be cancelled; a cancelled wait never holds the lock.
        """
        ...


class OutputExistsError(Exception):
    """A build's output is already kept: a build's output is written once."""


def output_hash(files: Iterable[tuple[str, str]]) -> str:
    """Hash an output folder from its files' paths and contents' hashes.

    The hash covers each file's path (relative to the folder, with `/`
    between folders) and the SHA-256 of its bytes, in path order: so it is the
    same for two folders exactly when their files are byte for byte the same,
    whatever order they are listed in, and file times never count.

    Args:
        files: Each file's relative path and the hex SHA-256 of its bytes.

    Returns:
        The hex SHA-256 of the manifest: one line per file, sorted by path:
        the path, a NUL character, the hex SHA-256, and a newline.
    """
    manifest = hashlib.sha256()
    for path, digest in sorted(files):
        manifest.update(f"{path}\0{digest}\n".encode())
    return manifest.hexdigest()
