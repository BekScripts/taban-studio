"""Taban Studio use cases that combine the domain, persistence, and outside clients.

This module is the package's public API. Consumers import from the package root
only::

    from taban_services import ClientService

Every service depends on protocols from `taban_domain` only; the app passes in
the implementations. Everything re-exported here is a supported contract.
Anything not listed in `__all__` is internal and may change without a version
bump.
"""

from taban_services.builds import (
    CHECK_PREFIX,
    NO_CLIENT,
    NO_INTAKE,
    QUEUE_LIMIT,
    UNREADABLE_INTAKE,
    BaseUrlError,
    BuildsBusyError,
    BuildService,
    BuildView,
    QueuedBuild,
)
from taban_services.clients import ClientService, ClientWithSites
from taban_services.intake import ClientIntake, IntakeService, read_intake_version
from taban_services.sites import SiteService, SiteWithVersion, read_version
from taban_services.team import TeamService

__all__ = [
    "CHECK_PREFIX",
    "NO_CLIENT",
    "NO_INTAKE",
    "QUEUE_LIMIT",
    "UNREADABLE_INTAKE",
    "BaseUrlError",
    "BuildService",
    "BuildView",
    "BuildsBusyError",
    "ClientIntake",
    "ClientService",
    "ClientWithSites",
    "IntakeService",
    "QueuedBuild",
    "SiteService",
    "SiteWithVersion",
    "TeamService",
    "read_intake_version",
    "read_version",
]

__version__ = "0.1.0"
