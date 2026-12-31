"""Publishing a built site: the interface a hosting target implements, and its rules.

Each client gets one hosting site. A `PublishTarget` creates it, deploys a
built output folder to it (as a draft for a preview, or live), reads a deploy,
restores an earlier deploy, and deletes a draft to withdraw its preview link.
`taban-api-clients` implements it for Netlify; nothing here does I/O.

Every way a deploy can end is a `SiteDeploy`. Exceptions are kept for the
target refusing or failing a request, and their messages never carry a
credential or anything the host sent back.
"""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, Protocol

DeployState = Literal["pending", "ready", "failed"]
"""Where a deploy stands.

- `pending`: the host has not finished it yet. Read it again later.
- `ready`: the host serves it. A live deploy is the site; a draft is a preview.
- `failed`: the host gave up on it, or refused it.
"""

HOSTING_SITE_NAME_LIMIT = 63
"""The longest hosting site name: it becomes one label of the host's address."""

_SITE_NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def hosting_site_name(slug: str, suffix: str) -> str:
    """Name a client's hosting site from its slug and a suffix the caller chose at random.

    The suffix keeps the name free on the host, where names are shared with
    everyone else's sites. Choosing it is the caller's job, so this stays pure.

    Args:
        slug: The client's slug, such as `fictional-falls-plumbing`.
        suffix: A short random suffix, such as `k3x9`.

    Returns:
        `<slug>-<suffix>`.

    Raises:
        ValueError: The name would not be lowercase letters and digits joined
            by single hyphens, or would be longer than `HOSTING_SITE_NAME_LIMIT`.
    """
    name = f"{slug}-{suffix}"
    if len(name) > HOSTING_SITE_NAME_LIMIT or not _SITE_NAME.fullmatch(name):
        raise ValueError(
            "a hosting site name is lowercase letters and digits joined by single hyphens,"
            f" at most {HOSTING_SITE_NAME_LIMIT} characters"
        )
    return name


@dataclass(frozen=True)
class HostingSite:
    """A client's site on the host.

    Attributes:
        site_id: The host's id for the site.
        name: The site's name on the host.
        address: The site's own https address on the host. A custom domain is
            not part of it.
    """

    site_id: str
    name: str
    address: str


@dataclass(frozen=True)
class SiteDeploy:
    """One deploy of a hosting site.

    Attributes:
        deploy_id: The host's id for the deploy.
        site_id: The hosting site it belongs to.
        state: Where it stands.
        draft: True for a preview, which never changes the live site.
        address: The https address that serves this deploy alone: a draft's
            preview link. None until the host gives one.
    """

    deploy_id: str
    site_id: str
    state: DeployState
    draft: bool
    address: str | None


class PublishTarget(Protocol):
    """A host that client sites are published to.

    Every method raises a `PublishTargetError` subclass when the host refuses
    or fails a request, and nothing else for a problem with the host.
    """

    async def create_site(self, name: str) -> HostingSite:
        """Create a client's hosting site, with nothing deployed yet.

        Args:
            name: The site's name, from `hosting_site_name`.

        Returns:
            The new site.
        """
        ...

    async def deploy(self, site_id: str, output_dir: Path, *, draft: bool) -> SiteDeploy:
        """Deploy a built output folder to a hosting site, and wait for the host.

        Only regular files inside `output_dir` are sent. A link anywhere in the
        folder, or the folder itself being a link, is refused before anything is
        sent.

        Args:
            site_id: The hosting site.
            output_dir: The builder's output folder.
            draft: True for a preview, which leaves the live site as it is.

        Returns:
            The deploy: `ready`, `failed`, or `pending` if the host had not
            finished when the time allowed ran out.

        Raises:
            PublishFailedError: The folder was refused, or the upload did not
                finish. The message says whether a deploy may have been created.
        """
        ...

    async def get_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Read a deploy of a hosting site as it stands now."""
        ...

    async def restore_deploy(self, site_id: str, deploy_id: str) -> SiteDeploy:
        """Make an earlier deploy of a hosting site the live one again (a rollback)."""
        ...

    async def delete_draft_deploy(self, site_id: str, deploy_id: str) -> None:
        """Delete a draft deploy, which withdraws its preview link.

        Raises:
            PublishFailedError: The deploy is not a draft. Nothing was deleted.
        """
        ...


class PublishTargetError(Exception):
    """A hosting target refused or failed a request.

    The message names the operation and says what went wrong in general terms.
    It never includes a credential, or a body or header the host sent.
    """


class PublishNotAuthorisedError(PublishTargetError):
    """The host refused the credential, or it may not do this."""


class PublishNotFoundError(PublishTargetError):
    """The host has no such site or deploy, or not under that site."""


class PublishRateLimitedError(PublishTargetError):
    """The host is limiting requests, and the retries allowed are spent.

    Args:
        message: What happened.
        retry_after: Seconds the host asked to wait, if it said.
    """

    def __init__(self, message: str, *, retry_after: float | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class PublishFailedError(PublishTargetError):
    """The request failed, or was refused before it was sent.

    The host failed every retry, a request timed out or could not be sent, the
    output folder was refused, or the deploy did not finish uploading in time.
    """


class PublishUnexpectedError(PublishTargetError):
    """The host answered in a way the target does not understand.

    A status it does not expect, a redirect, an answer that is not JSON or too
    large, or one missing a field it needs.
    """
