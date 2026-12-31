"""A thin client for Netlify's API: client hosting sites and their deploys.

`NetlifyClient` implements `taban_domain.PublishTarget` with six endpoints of
Netlify's API and no others: createSite, createSiteDeploy, uploadDeployFile,
getSiteDeploy, restoreSiteDeploy and deleteSiteDeploy.
`docs/reference/netlify-client.md` links each to Netlify's reference. Nothing
here touches DNS, a domain, email, an account, a team or billing.

A deploy sends Netlify the SHA-1 of every file in the output folder, uploads
only the files Netlify asks for, and polls until the deploy is ready or failed.
The folder is opened once, without following a link, and every file is read
through that open folder, so a link swapped in later cannot lead a read outside.

The token is a constructor argument, sent only in the `Authorization` header.
No message this module raises holds the token, a URL from Netlify, or anything
Netlify sent back.
"""

import asyncio
import email.utils
import hashlib
import json
import os
import re
import stat
import time
from collections.abc import Awaitable, Callable, Generator
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Literal, NoReturn, cast
from urllib.parse import quote, urlsplit

import httpx2
from pydantic import BaseModel, ConfigDict, ValidationError

from taban_domain import (
    DeployState,
    HostingSite,
    PublishFailedError,
    PublishNotAuthorisedError,
    PublishNotFoundError,
    PublishRateLimitedError,
    PublishUnexpectedError,
    SiteDeploy,
)

NETLIFY_API_URL = "https://api.netlify.com/api/v1"
"""Where Netlify's API lives. Every request goes under this address, and nowhere else."""

USER_AGENT = "taban-studio"
"""Who is calling, as Netlify asks API clients to say."""

DEFAULT_REQUEST_SECONDS = 30.0
"""The most one try of one request may take. Netlify ends any request at 30 seconds."""

DEFAULT_DEPLOY_SECONDS = 600.0
"""The most a deploy may take after the folder is read: creating, uploading, polling, retrying."""

DEFAULT_POLL_SECONDS = 2.0
"""The pause between two reads of a deploy that is not finished."""

DEFAULT_MAX_ATTEMPTS = 4
"""Tries of one request, including the first."""

DEFAULT_MAX_RETRY_WAIT = 60.0
"""The longest pause before a retry. A longer wait asked for ends the request."""

DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024
"""The largest answer accepted. A deploy's answer lists one SHA-1 per file it needs."""

DEFAULT_MAX_FILES = 20_000
"""The most files a deploy may hold."""

DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024
"""The largest file a deploy may upload."""

DEFAULT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024
"""The most a deploy's files may hold together."""

_ID = re.compile(r"[A-Za-z0-9-]{1,64}")
_SHA1 = re.compile(r"[0-9a-f]{40}")
_RETRIED_STATUSES = frozenset({500, 502, 503, 504})
_PREPARING_STATES = frozenset({"new", "preparing"})
_FAILED_STATES = frozenset({"error", "rejected"})
_REFUSED_IN_PATHS = ("#", "?", "\\", "\0")
_CHUNK = 1024 * 1024
_DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
_FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK

Creates = Literal["site", "deploy"]


class _OutOfTimeError(Exception):
    """The deploy's deadline would pass before the next request or pause ends."""


class _TooLargeError(Exception):
    """An answer passed the size limit while it was read."""


@dataclass(frozen=True)
class _Reply:
    status: int
    headers: httpx2.Headers
    body: bytes


@dataclass(frozen=True)
class _File:
    """A file in the output folder, as it was when the folder was read."""

    key: str
    parts: tuple[str, ...]
    size: int
    sha1: str


class _Answer(BaseModel):
    model_config = ConfigDict(extra="ignore", strict=True, frozen=True)


class _Site(_Answer):
    id: str
    name: str
    ssl_url: str


class _Deploy(_Answer):
    id: str
    site_id: str
    state: str
    draft: bool | None = None
    deploy_ssl_url: str | None = None
    required: list[str] | None = None


class NetlifyClient:
    """Netlify, as a `taban_domain.PublishTarget`.

    Every request has a time limit and a size limit on its answer, and never
    follows a redirect. A 429, or a connection that could not be made, is
    retried. A 5xx, a timeout or another transport failure is retried too,
    except for creating a site or a deploy: those may have been carried out,
    so they fail at once and say so. The pause before a retry is what
    `Retry-After` asks for, else what `X-RateLimit-Reset` implies for a 429,
    else 1, 2 and 4 seconds.

    Args:
        http: The HTTP client to send requests with. The caller owns it and
            closes it. Its own base URL is never used.
        token: The Netlify access token. Sent only as `Authorization: Bearer`.
        base_url: Netlify's API address. Must be https.
        request_seconds: The most one try of one request may take.
        deploy_seconds: The most a deploy may take after its folder is read.
        poll_seconds: The pause between two reads of an unfinished deploy.
        max_attempts: Tries of one request, including the first.
        max_retry_wait: The longest pause before a retry.
        max_response_bytes: The largest answer accepted.
        max_files: The most files a deploy may hold.
        max_file_bytes: The largest file a deploy may upload.
        max_total_bytes: The most a deploy's files may hold together.
        sleep: Pauses; replaced in tests.
        clock: Seconds on a clock that only goes forward; replaced in tests.
        now: The time as seconds since the epoch, to read rate-limit headers.

    Raises:
        ValueError: The token is empty or holds a space or control character,
            or `base_url` is not a plain https address.
    """

    def __init__(
        self,
        http: httpx2.AsyncClient,
        token: str,
        *,
        base_url: str = NETLIFY_API_URL,
        request_seconds: float = DEFAULT_REQUEST_SECONDS,
        deploy_seconds: float = DEFAULT_DEPLOY_SECONDS,
        poll_seconds: float = DEFAULT_POLL_SECONDS,
        max_attempts: int = DEFAULT_MAX_ATTEMPTS,
        max_retry_wait: float = DEFAULT_MAX_RETRY_WAIT,
        max_response_bytes: int = DEFAULT_MAX_RESPONSE_BYTES,
        max_files: int = DEFAULT_MAX_FILES,
        max_file_bytes: int = DEFAULT_MAX_FILE_BYTES,
        max_total_bytes: int = DEFAULT_MAX_TOTAL_BYTES,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        clock: Callable[[], float] = time.monotonic,
        now: Callable[[], float] = time.time,
    ) -> None:
        if not token or not token.isprintable() or " " in token:
            raise ValueError("a token is required, with no space or control character")
        if not _plain_https(base_url, path_allowed=True):
            raise ValueError("the base URL must be a plain https address")
        if max_attempts < 1:
            raise ValueError("max_attempts must be at least 1")
        self._http = http
        self._base = base_url.rstrip("/")
        self._headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        }
        self._request_seconds = request_seconds
        self._deploy_seconds = deploy_seconds
        self._poll_seconds = poll_seconds
        self._max_attempts = max_attempts
        self._max_retry_wait = max_retry_wait
        self._max_response_bytes = max_response_bytes
        self._max_files = max_files
        self._max_file_bytes = max_file_bytes
        self._max_total_bytes = max_total_bytes
        self._sleep = sleep
        self._clock = clock
        self._now = now

    def __repr__(self) -> str:
        """Show the client without its token."""
        return f"NetlifyClient(base_url={self._base!r})"

    async def create_site(self, name: str) -> HostingSite:
        """Create a hosting site with this name, and nothing else set.

        Uses createSite (`POST /sites`). Only `name` is sent: no domain, DNS,
        repository, password or build setting.

        Args:
            name: The site's name, from `taban_domain.hosting_site_name`.

        Returns:
            The new site.

        Raises:
            PublishFailedError: The request failed in a way that may have
                created the site anyway. The message says to check first.
        """
        body = await self._call(
            "createSite", "POST", "/sites", payload={"name": name}, creates="site"
        )
        site = _parse("createSite", body, _Site)
        if not _ID.fullmatch(site.id):
            _unexpected("createSite", "lacks a valid 'id'")
        if not _plain_https(site.ssl_url, path_allowed=False):
            _unexpected("createSite", "lacks a valid 'ssl_url'")
        return HostingSite(site_id=site.id, name=site.name, address=site.ssl_url)

    async def deploy(self, site_id: str, output_dir: Path, *, draft: bool) -> SiteDeploy:
        """Deploy an output folder to a hosting site, by file digest.

        Reads the whole folder first, refusing any link and anything but folders
        and regular files. Then, within `deploy_seconds`: creates the deploy
        with createSiteDeploy (`async`, so Netlify works out what it needs),
        polls getSiteDeploy while it is preparing, uploads each requested file
        once with uploadDeployFile, re-reading it and checking it is unchanged,
        and polls until the deploy is ready or failed.

        Args:
            site_id: The hosting site.
            output_dir: The builder's output folder. Must not be a link.
            draft: True for a preview, which leaves the live site as it is.

        Returns:
            The deploy: `ready`, `failed`, or `pending` if Netlify was still
            working on it when `deploy_seconds` ran out after the upload.

        Raises:
            ValueError: `site_id` is not a Netlify id.
            PublishFailedError: The folder was refused or changed while it was
                sent, the upload did not finish in time (the message names the
                deploy, and no other deploy is started), or creating the deploy
                failed in a way that may have created it anyway.
        """
        _check_id("site", site_id)
        root_fd, files = await asyncio.to_thread(self._read_folder, output_dir)
        try:
            return await self._deploy(site_id, root_fd, files, draft=draft)
        finally:
            os.close(root_fd)

    async def get_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Read a deploy of a hosting site, with getSiteDeploy.

        Raises:
            ValueError: An id is not a Netlify id.
        """
        _check_id("site", site_id)
        _check_id("deploy", deploy_id)
        return _result(await self._read_deploy(site_id, deploy_id, deadline=None))

    async def restore_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Publish an earlier deploy of a hosting site again, with restoreSiteDeploy.

        This names the deploy to go back to, rather than Netlify's own rollback,
        which goes to a deploy the client cannot see.

        Raises:
            ValueError: An id is not a Netlify id.
        """
        _check_id("site", site_id)
        _check_id("deploy", deploy_id)
        path = f"/sites/{site_id}/deploys/{deploy_id}/restore"
        body = await self._call("restoreSiteDeploy", "POST", path)
        return _result(_check_deploy("restoreSiteDeploy", body, site_id, None))

    async def delete_draft_deploy(self, site_id: str, deploy_id: str) -> None:
        """Delete a draft deploy, with deleteSiteDeploy, after reading it.

        Raises:
            ValueError: An id is not a Netlify id.
            PublishFailedError: The deploy is not a draft; nothing was deleted.
        """
        _check_id("site", site_id)
        _check_id("deploy", deploy_id)
        deploy = await self._read_deploy(site_id, deploy_id, deadline=None)
        if deploy.draft is not True:
            raise PublishFailedError(
                f"deploy {deploy_id} is not a draft, and only a draft deploy may be deleted"
            )
        await self._call("deleteSiteDeploy", "DELETE", f"/sites/{site_id}/deploys/{deploy_id}")

    async def _deploy(
        self, site_id: str, root_fd: int, files: dict[str, _File], *, draft: bool
    ) -> SiteDeploy:
        deadline = self._clock() + self._deploy_seconds
        digests = {file.key: file.sha1 for file in files.values()}
        by_digest = {file.sha1: file for file in sorted(files.values(), key=lambda f: f.key)}
        try:
            body = await self._call(
                "createSiteDeploy",
                "POST",
                f"/sites/{site_id}/deploys",
                payload={"files": digests, "draft": draft, "async": True},
                creates="deploy",
                deadline=deadline,
            )
        except _OutOfTimeError:
            raise PublishFailedError(
                "createSiteDeploy ran out of time; the deploy may have been created,"
                " so check before trying again"
            ) from None
        deploy = _check_deploy("createSiteDeploy", body, site_id, None)
        try:
            while deploy.state in _PREPARING_STATES:
                await self._pause(deadline)
                deploy = await self._read_deploy(site_id, deploy.id, deadline=deadline)
            if deploy.state in _FAILED_STATES:
                return _result(deploy)
            for file in self._requested(deploy, by_digest):
                await self._upload(root_fd, deploy.id, file, deadline)
        except _OutOfTimeError:
            raise PublishFailedError(
                f"deploy {deploy.id} ran out of time before its upload finished;"
                " it was left unfinished, and no other deploy was started"
            ) from None
        try:
            while deploy.state not in _FAILED_STATES and deploy.state != "ready":
                await self._pause(deadline)
                deploy = await self._read_deploy(site_id, deploy.id, deadline=deadline)
        except _OutOfTimeError:
            pass
        return _result(deploy)

    @staticmethod
    def _requested(deploy: _Deploy, by_digest: dict[str, _File]) -> list[_File]:
        """The files Netlify asked for, one per digest, or none when the deploy is ready."""
        if deploy.required is None:
            if deploy.state == "ready":
                return []
            _unexpected("getSiteDeploy", "gives no list of files to upload")
        wanted: list[_File] = []
        for digest in sorted(set(deploy.required)):
            file = by_digest.get(digest) if _SHA1.fullmatch(digest) else None
            if file is None:
                _unexpected("getSiteDeploy", "asks for a file that was not offered")
            wanted.append(file)
        return wanted

    async def _upload(self, root_fd: int, deploy_id: str, file: _File, deadline: float) -> None:
        data = await asyncio.to_thread(_read_again, root_fd, file)
        if data is None:
            raise PublishFailedError(
                f"the output folder changed during deploy {deploy_id}:"
                f" {file.key!r} was not uploaded, and the deploy was left unfinished"
            )
        await self._call(
            "uploadDeployFile",
            "PUT",
            f"/deploys/{deploy_id}/files/{quote(file.key.lstrip('/'), safe='/')}",
            content=data,
            deadline=deadline,
        )

    async def _read_deploy(
        self, site_id: str, deploy_id: str, *, deadline: float | None
    ) -> _Deploy:
        path = f"/sites/{site_id}/deploys/{deploy_id}"
        body = await self._call("getSiteDeploy", "GET", path, deadline=deadline)
        return _check_deploy("getSiteDeploy", body, site_id, deploy_id)

    async def _pause(self, deadline: float) -> None:
        if self._clock() + self._poll_seconds >= deadline:
            raise _OutOfTimeError
        await self._sleep(self._poll_seconds)

    async def _call(
        self,
        op: str,
        method: str,
        path: str,
        *,
        payload: object = None,
        content: bytes | None = None,
        creates: Creates | None = None,
        deadline: float | None = None,
    ) -> bytes:
        """Send one request, with its retries, and return the body of a 2xx answer.

        Every error is raised outside an `except` block, so none carries the
        transport's exception (and with it the request and its headers).
        """
        url = self._base + path
        headers = dict(self._headers)
        if content is not None:
            headers["Content-Type"] = "application/octet-stream"
        for attempt in range(1, self._max_attempts + 1):
            seconds, clipped = self._limit(deadline)
            outcome = await self._attempt(method, url, headers, payload, content, seconds)
            hint: float | None = None
            if outcome == "too large":
                _unexpected(op, f"is larger than {self._max_response_bytes} bytes")
            if isinstance(outcome, str):
                if outcome == "timed out" and clipped:
                    raise _OutOfTimeError
                status = None
                retried = outcome == "could not connect" or creates is None
                reason = outcome
            else:
                status = outcome.status
                if 200 <= status < 300:
                    return outcome.body
                _refuse(op, status)
                retried = status == 429 or (status in _RETRIED_STATUSES and creates is None)
                reason = f"answered HTTP {status}"
                hint = self._hint(outcome.headers, rate_limited=status == 429)
            if not retried:
                raise PublishFailedError(
                    f"{op} {reason}; the {creates} may have been created,"
                    " so check before trying again"
                )
            wait = hint if hint is not None else 2.0 ** (attempt - 1)
            if attempt == self._max_attempts or wait > self._max_retry_wait:
                if status == 429:
                    raise PublishRateLimitedError(
                        f"Netlify is limiting requests: {op} answered HTTP 429", retry_after=hint
                    )
                raise PublishFailedError(f"{op} {reason}, after {attempt} tries")
            if deadline is not None and self._clock() + wait >= deadline:
                raise _OutOfTimeError
            await self._sleep(wait)
        raise AssertionError("unreachable: the last try returns or raises")  # pragma: no cover

    def _limit(self, deadline: float | None) -> tuple[float, bool]:
        """The time one try may take, and whether the deadline is what limits it."""
        if deadline is None:
            return self._request_seconds, False
        remaining = deadline - self._clock()
        if remaining <= 0:
            raise _OutOfTimeError
        return min(self._request_seconds, remaining), remaining < self._request_seconds

    async def _attempt(
        self,
        method: str,
        url: str,
        headers: dict[str, str],
        payload: object,
        content: bytes | None,
        seconds: float,
    ) -> _Reply | str:
        """One try: the answer, or why there was none."""
        try:
            async with asyncio.timeout(seconds):
                return await self._exchange(method, url, headers, payload, content)
        except TimeoutError:
            return "timed out"
        except _TooLargeError:
            return "too large"
        except (httpx2.ConnectError, httpx2.ConnectTimeout):
            return "could not connect"
        except httpx2.HTTPError as error:
            return f"failed in transit ({type(error).__name__})"

    async def _exchange(
        self,
        method: str,
        url: str,
        headers: dict[str, str],
        payload: object,
        content: bytes | None,
    ) -> _Reply:
        async with self._http.stream(
            method,
            url,
            headers=headers,
            json=payload,
            content=content,
            follow_redirects=False,
        ) as response:
            body = bytearray()
            async for chunk in response.aiter_bytes():
                body.extend(chunk)
                if len(body) > self._max_response_bytes:
                    raise _TooLargeError
            return _Reply(response.status_code, response.headers, bytes(body))

    def _hint(self, headers: httpx2.Headers, *, rate_limited: bool) -> float | None:
        """Seconds to wait that the answer asks for, if it says."""
        retry_after = headers.get("Retry-After", "").strip()
        if retry_after:
            if _seconds(retry_after):
                return float(retry_after)
            try:
                when = email.utils.parsedate_to_datetime(retry_after).timestamp()
            except (TypeError, ValueError, IndexError, OverflowError):
                when = None
            if when is not None:
                return max(0.0, when - self._now())
        reset = headers.get("X-RateLimit-Reset", "").strip()
        if rate_limited and _seconds(reset):
            return max(0.0, float(reset) - self._now())
        return None

    def _read_folder(self, output_dir: Path) -> tuple[int, dict[str, _File]]:
        """Open the output folder without following a link, and describe every file in it."""
        root_fd = _open_root(output_dir)
        try:
            files = self._scan(root_fd)
        except BaseException:
            os.close(root_fd)
            raise
        return root_fd, files

    def _scan(self, root_fd: int) -> dict[str, _File]:
        files: dict[str, _File] = {}
        total = 0
        # os.fwalk is a generator; closing it closes the folders it holds open.
        walker = cast(
            "Generator[tuple[str, list[str], list[str], int]]",
            os.fwalk(".", follow_symlinks=False, dir_fd=root_fd, onerror=_raise),
        )
        unreadable = False
        try:
            for directory, folders, names, dir_fd in walker:
                here = PurePosixPath(directory).parts
                for name in sorted([*folders, *names]):
                    key = "/" + "/".join((*here, name))
                    if any(part in name for part in _REFUSED_IN_PATHS) or not _utf8(name):
                        _refuse_file(key, "has a name Netlify cannot serve")
                    mode = os.stat(name, dir_fd=dir_fd, follow_symlinks=False).st_mode
                    if stat.S_ISLNK(mode):
                        _refuse_file(key, "is a link")
                    if stat.S_ISDIR(mode):
                        continue
                    if not stat.S_ISREG(mode):
                        _refuse_file(key, "is not a regular file")
                    if len(files) == self._max_files:
                        raise PublishFailedError(
                            f"the output folder holds more than {self._max_files} files"
                        )
                    file = self._describe(dir_fd, name, key, (*here, name))
                    total += file.size
                    if total > self._max_total_bytes:
                        raise PublishFailedError(
                            f"the output folder holds more than {self._max_total_bytes} bytes"
                        )
                    files[key] = file
        except OSError:
            unreadable = True
        finally:
            walker.close()
        if unreadable:
            raise PublishFailedError("the output folder could not be read")
        if not files:
            raise PublishFailedError("the output folder holds no files")
        return files

    def _describe(self, dir_fd: int, name: str, key: str, parts: tuple[str, ...]) -> _File:
        fd = os.open(name, _FILE_FLAGS, dir_fd=dir_fd)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                _refuse_file(key, "is not a regular file")
            if info.st_size > self._max_file_bytes:
                _refuse_file(key, f"is larger than {self._max_file_bytes} bytes")
            data = _read_fd(fd, info.st_size)
        finally:
            os.close(fd)
        if data is None:
            _refuse_file(key, "changed while it was read")
        return _File(key=key, parts=parts, size=len(data), sha1=_sha1(data))


def _open_root(output_dir: Path) -> int:
    """Open the output folder itself, refusing it if it is a link."""
    try:
        mode: int | None = output_dir.lstat().st_mode
    except OSError:
        mode = None
    if mode is None:
        raise PublishFailedError("the output folder does not exist")
    if stat.S_ISLNK(mode):
        raise PublishFailedError("the output folder is a link, which is refused")
    if not stat.S_ISDIR(mode):
        raise PublishFailedError("the output folder is not a folder")
    try:
        fd: int | None = os.open(output_dir, _DIR_FLAGS)
    except OSError:
        fd = None
    if fd is None:
        raise PublishFailedError("the output folder could not be opened")
    return fd


def _read_again(root_fd: int, file: _File) -> bytes | None:
    """Read a file again through the open root, or None if it is not the file that was read.

    Each folder on the way is opened from the one before it, refusing a link,
    so a folder swapped for a link since the first read leads nowhere.
    """
    opened: list[int] = []
    try:
        here = root_fd
        for part in file.parts[:-1]:
            here = os.open(part, _DIR_FLAGS, dir_fd=here)
            opened.append(here)
        fd = os.open(file.parts[-1], _FILE_FLAGS, dir_fd=here)
        opened.append(fd)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size != file.size:
            return None
        data = _read_fd(fd, file.size)
    except OSError:
        return None
    finally:
        for fd in reversed(opened):
            os.close(fd)
    if data is None or _sha1(data) != file.sha1:
        return None
    return data


def _read_fd(fd: int, size: int) -> bytes | None:
    """Read exactly `size` bytes from an open file, or None if it holds more or fewer."""
    data = bytearray()
    while len(data) <= size:
        chunk = os.read(fd, min(_CHUNK, size + 1 - len(data)))
        if not chunk:
            break
        data.extend(chunk)
    return bytes(data) if len(data) == size else None


def _seconds(value: str) -> bool:
    """Whether a header value is a whole number of seconds, in ASCII digits only."""
    return value.isascii() and value.isdigit()


def _sha1(data: bytes) -> str:
    return hashlib.sha1(data, usedforsecurity=False).hexdigest()


def _utf8(name: str) -> bool:
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _raise(error: OSError) -> NoReturn:
    raise error


def _refuse_file(key: str, why: str) -> NoReturn:
    raise PublishFailedError(f"the output folder was refused: {key!r} {why}")


def _plain_https(address: str, *, path_allowed: bool) -> bool:
    """Whether an address is https with a host, and no user, query, fragment or odd character."""
    if not address.isprintable() or any(char.isspace() for char in address):
        return False
    try:
        parts = urlsplit(address)
        host = parts.hostname
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and bool(host)
        and "@" not in parts.netloc
        and not parts.query
        and not parts.fragment
        and (path_allowed or parts.path in ("", "/"))
    )


def _check_id(kind: str, value: str) -> None:
    if not _ID.fullmatch(value):
        raise ValueError(f"a {kind} id is 1 to 64 letters, digits and hyphens")


def _unexpected(op: str, what: str) -> NoReturn:
    raise PublishUnexpectedError(f"Netlify's answer to {op} {what}")


def _refuse(op: str, status: int) -> None:
    """Raise the error a status means, unless it is one worth retrying."""
    if 300 <= status < 400:
        _unexpected(op, f"is a redirect (HTTP {status}), which is never followed")
    if status in (401, 403):
        raise PublishNotAuthorisedError(f"Netlify refused {op}: HTTP {status}")
    if status == 404:
        raise PublishNotFoundError(f"Netlify found nothing for {op}: HTTP 404")
    if status != 429 and status not in _RETRIED_STATUSES:
        _unexpected(op, f"is HTTP {status}")


def _parse[M: _Answer](op: str, body: bytes, model: type[M]) -> M:
    try:
        document: object = json.loads(body)
    except ValueError:
        document = None
    if not isinstance(document, dict):
        _unexpected(op, "is not a JSON object")
    try:
        return model.model_validate(document)
    except ValidationError as error:
        location = error.errors()[0]["loc"]
    field = str(location[0]) if location else "?"
    _unexpected(op, f"lacks a valid {field!r}")


def _check_deploy(op: str, body: bytes, site_id: str, deploy_id: str | None) -> _Deploy:
    deploy = _parse(op, body, _Deploy)
    if not _ID.fullmatch(deploy.id):
        _unexpected(op, "lacks a valid 'id'")
    if deploy.site_id != site_id:
        _unexpected(op, "is about another site")
    if deploy_id is not None and deploy.id != deploy_id:
        _unexpected(op, "is about another deploy")
    if deploy.deploy_ssl_url is not None and not _plain_https(
        deploy.deploy_ssl_url, path_allowed=False
    ):
        _unexpected(op, "lacks a valid 'deploy_ssl_url'")
    return deploy


def _result(deploy: _Deploy) -> SiteDeploy:
    state: DeployState
    if deploy.state == "ready":
        state = "ready"
    elif deploy.state in _FAILED_STATES:
        state = "failed"
    else:
        state = "pending"
    return SiteDeploy(
        deploy_id=deploy.id,
        site_id=deploy.site_id,
        state=state,
        draft=deploy.draft is True,
        address=deploy.deploy_ssl_url,
    )
