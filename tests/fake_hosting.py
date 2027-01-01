"""A host that exists only in memory, for the publishing and preview tests. It opens no connection.

Import with `from fake_hosting import FakeHosting, Step`, or `PreviewHosting`
for previews, which takes drafts only. It counts every call,
so a test can prove that nothing was asked twice, and it ends each deploy or
rollback the way the test queued with `then`.
"""

from __future__ import annotations

import asyncio
import socket
from collections import deque
from dataclasses import dataclass, field, replace
from itertools import count
from typing import TYPE_CHECKING, Any

import httpx2

from taban_domain import HostingSite, PublishNotFoundError, SiteDeploy

if TYPE_CHECKING:
    from pathlib import Path

    import pytest

SECRET = "fictional-host-secret"  # noqa: S105 — a word to look for in logs and answers
"""In every address and error message of the fake's: nothing may log or return it."""


@dataclass(frozen=True)
class Step:
    """How the fake treats one deploy or rollback.

    Attributes:
        lands: Whether the host carries it out: the deploy exists and is live.
        error: Raised instead of answering, before or after it landed.
        answer: Changes to the answer given: `SiteDeploy` fields.
        hangs: Never answer.
    """

    lands: bool = True
    error: Exception | None = None
    answer: dict[str, object] = field(default_factory=dict)
    hangs: bool = False


class FakeHosting:
    """A `PublishTarget` in memory.

    Attributes:
        calls: Every call, in order: its name and the ids given.
        create_error: Raised by `create_site`, after creating when `create_lands`.
        create_hangs: Never answer `create_site`.
        read_error: Raised by `get_deploy`.
        gate: Every deploy and rollback waits for it.
        live: The deploy each hosting site serves.
        deploys: Every deploy there is.
    """

    def __init__(self) -> None:
        self.calls: list[tuple[str, ...]] = []
        self.create_error: Exception | None = None
        self.create_lands = True
        self.create_hangs = False
        self.read_error: Exception | None = None
        self.read_hangs = False
        self.gate: asyncio.Event | None = None
        self.live: dict[str, str] = {}
        self.deploys: dict[str, SiteDeploy] = {}
        self.sites: dict[str, str] = {}
        self._steps: deque[Step] = deque()
        self._numbers = count(1)

    def then(self, *steps: Step) -> None:
        """Queue how the next deploys and rollbacks go; after these, they land."""
        self._steps.extend(steps)

    def count(self, name: str) -> int:
        """How many times a method was called."""
        return sum(call[0] == name for call in self.calls)

    async def create_site(self, name: str) -> HostingSite:
        """Create a hosting site."""
        self.calls.append(("create_site", name))
        if self.create_hangs:
            await asyncio.Event().wait()
        site_id = f"host-site-{next(self._numbers)}"
        if self.create_lands:
            self.sites[name] = site_id
        if self.create_error is not None:
            raise self.create_error
        return HostingSite(site_id=site_id, name=name, address=f"https://{name}.{SECRET}.example")

    async def deploy(self, site_id: str, folder: Path, *, draft: bool) -> SiteDeploy:
        """Upload a folder and make it live."""
        assert (folder / "index.html").is_file()
        deploy_id = f"deploy-{next(self._numbers)}"
        self.calls.append(("deploy", site_id, str(draft)))
        return await self._carry_out(site_id, deploy_id)

    async def restore_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Make an earlier deploy live again."""
        self.calls.append(("restore_deploy", site_id, deploy_id))
        return await self._carry_out(site_id, deploy_id)

    async def get_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Read one deploy."""
        self.calls.append(("get_deploy", site_id, deploy_id))
        if self.read_hangs:
            await asyncio.Event().wait()
        if self.read_error is not None:
            raise self.read_error
        if deploy_id not in self.deploys:
            raise PublishNotFoundError(f"no deploy at {SECRET}")
        return self.deploys[deploy_id]

    async def delete_draft_deploy(self, site_id: str, deploy_id: str) -> None:
        """Refuse: publishing makes no drafts, and must never delete anything."""
        raise AssertionError(f"nothing may delete a deploy: {site_id}, {deploy_id}")

    def set(self, deploy_id: str, **changes: object) -> None:
        """Change what the host says about a deploy from now on."""
        self.deploys[deploy_id] = replace(self.deploys[deploy_id], **changes)  # type: ignore[arg-type]  # each test names real fields

    def _land(self, site_id: str, deploy_id: str) -> None:
        if site_id in self.live:
            self.set(self.live[site_id], live=False)
        self.live[site_id] = deploy_id
        self.deploys[deploy_id] = SiteDeploy(
            deploy_id=deploy_id,
            site_id=site_id,
            state="ready",
            draft=False,
            address=f"https://{deploy_id}.{SECRET}.example",
            live=True,
        )

    async def _carry_out(self, site_id: str, deploy_id: str) -> SiteDeploy:
        step = self._steps.popleft() if self._steps else Step()
        if self.gate is not None:
            await self.gate.wait()
        if step.lands:
            self._land(site_id, deploy_id)
        if step.hangs:
            await asyncio.Event().wait()
        if step.error is not None:
            raise step.error
        answer = self.deploys.get(deploy_id) or SiteDeploy(
            deploy_id=deploy_id, site_id=site_id, state="ready", draft=False, address=None
        )
        return replace(answer, **step.answer)  # type: ignore[arg-type]  # each test names real fields


class PreviewHosting(FakeHosting):
    """A host for preview links: it takes drafts only, and keeps what each received.

    Asked for anything that could change a live site, it fails the test. A
    draft never becomes the deploy a hosting site serves.

    Attributes:
        received: Every file of each deploy, by its path in the folder.
        delete_lands: Whether a delete takes the draft away.
        delete_error: Raised by `delete_draft_deploy`, after deleting when
            `delete_lands`.
        delete_hangs: Never answer `delete_draft_deploy`.
        fail_reads_after_delete: Raised by every read once a delete was asked for.
    """

    def __init__(self) -> None:
        super().__init__()
        self.received: dict[str, dict[str, bytes]] = {}
        self.delete_lands = True
        self.delete_error: Exception | None = None
        self.delete_hangs = False
        self.fail_reads_after_delete: Exception | None = None

    @classmethod
    def beside(cls, published: FakeHosting) -> PreviewHosting:
        """The same host, as a publish left it, now asked for previews."""
        host = cls()
        host.live, host.deploys, host.sites = published.live, published.deploys, published.sites
        host._numbers = published._numbers
        return host

    async def deploy(self, site_id: str, folder: Path, *, draft: bool) -> SiteDeploy:
        """Upload a folder as a draft."""
        assert draft is True, "a preview may only ever be a draft"
        deploy_id = f"deploy-{next(self._numbers)}"
        self.calls.append(("deploy", site_id, str(draft)))
        self.received[deploy_id] = {
            path.relative_to(folder).as_posix(): path.read_bytes()
            for path in sorted(folder.rglob("*"))
            if path.is_file()
        }
        return await self._carry_out(site_id, deploy_id)

    async def restore_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Refuse: a preview never changes what is live."""
        raise AssertionError(f"a preview may not restore a deploy: {site_id}, {deploy_id}")

    async def get_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Read one deploy."""
        if self.fail_reads_after_delete is not None and self.count("delete_draft_deploy"):
            self.calls.append(("get_deploy", site_id, deploy_id))
            raise self.fail_reads_after_delete
        return await super().get_deploy(site_id, deploy_id)

    async def delete_draft_deploy(self, site_id: str, deploy_id: str) -> None:
        """Delete a draft; anything else fails the test."""
        self.calls.append(("delete_draft_deploy", site_id, deploy_id))
        known = self.deploys.get(deploy_id)
        assert known is None or (known.draft and not known.live), "only a draft may be deleted"
        if self.delete_lands:
            self.deploys.pop(deploy_id, None)
        if self.delete_hangs:
            await asyncio.Event().wait()
        if self.delete_error is not None:
            raise self.delete_error

    def _land(self, site_id: str, deploy_id: str) -> None:
        self.deploys[deploy_id] = SiteDeploy(
            deploy_id=deploy_id,
            site_id=site_id,
            state="ready",
            draft=True,
            address=f"https://{deploy_id}--draft.{SECRET}.example",
            live=False,
        )


class NetworkDeniedError(RuntimeError):
    """A test tried to reach something other than this computer."""


def deny_network(monkeypatch: pytest.MonkeyPatch) -> None:
    """Make every connection Python opens fail, except to this computer.

    The throwaway PostgreSQL is on 127.0.0.1; its driver connects through its
    own library, and never through these calls.
    """

    def local(address: object) -> bool:
        return isinstance(address, str) or (
            isinstance(address, tuple) and address[0] in ("127.0.0.1", "::1", "localhost")
        )

    real_connect = socket.socket.connect
    real_connect_ex = socket.socket.connect_ex

    def connect(self: socket.socket, address: Any) -> None:
        if not local(address):
            raise NetworkDeniedError("publishing tests may not reach the network")
        real_connect(self, address)

    def connect_ex(self: socket.socket, address: Any) -> int:
        if not local(address):
            raise NetworkDeniedError("publishing tests may not reach the network")
        return real_connect_ex(self, address)

    async def refuse(*args: object, **kwargs: object) -> None:
        raise NetworkDeniedError("publishing tests may not reach the network")

    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket.socket, "connect_ex", connect_ex)
    monkeypatch.setattr(httpx2.AsyncHTTPTransport, "handle_async_request", refuse)
