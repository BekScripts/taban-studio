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
from taban_services.evaluation import (
    CHECKS,
    CannedAnswer,
    CannedWordsGenerator,
    CheckName,
    CheckResult,
    Evaluation,
    EvaluationCase,
    Finding,
    Measurement,
    Scorecard,
    ScoreRow,
    SiteChange,
    evaluate,
    score_site,
)
from taban_services.generation import (
    Clock,
    GeneratedSite,
    GenerationFailedError,
    GenerationFailure,
    SiteGenerator,
    SkeletonGenerator,
    StepTime,
    Usage,
)
from taban_services.hosting import (
    RECORD_PAUSES,
    HostingClaimUnclearError,
    HostingSitePendingError,
    HostingTarget,
    OtherSiteError,
)
from taban_services.intake import ClientIntake, IntakeService, read_intake_version
from taban_services.previews import (
    PREVIEW_QUEUE_LIMIT,
    CannotRemovePreviewError,
    PreviewInProgressError,
    PreviewNotRecordedError,
    PreviewRun,
    PreviewsBusyError,
    PreviewService,
    QueuedPreview,
    RemovalInProgressError,
    TooManyUnknownPreviewsError,
)
from taban_services.publishes import (
    PUBLISH_QUEUE_LIMIT,
    BuildNeededError,
    CannotRestoreError,
    HostingSiteUnclearError,
    HostUnavailableError,
    PublishesBusyError,
    PublishInProgressError,
    PublishNotRecordedError,
    PublishRun,
    PublishService,
    PublishUnresolvedError,
    QueuedPublish,
    StillWorkingError,
    published_builds,
)
from taban_services.replay import ReplayGenerator
from taban_services.sites import SiteService, SiteWithVersion, read_version
from taban_services.team import TeamService

__all__ = [
    "CHECKS",
    "CHECK_PREFIX",
    "NO_CLIENT",
    "NO_INTAKE",
    "PREVIEW_QUEUE_LIMIT",
    "PUBLISH_QUEUE_LIMIT",
    "QUEUE_LIMIT",
    "RECORD_PAUSES",
    "UNREADABLE_INTAKE",
    "BaseUrlError",
    "BuildNeededError",
    "BuildService",
    "BuildView",
    "BuildsBusyError",
    "CannedAnswer",
    "CannedWordsGenerator",
    "CannotRemovePreviewError",
    "CannotRestoreError",
    "CheckName",
    "CheckResult",
    "ClientIntake",
    "ClientService",
    "ClientWithSites",
    "Clock",
    "Evaluation",
    "EvaluationCase",
    "Finding",
    "GeneratedSite",
    "GenerationFailedError",
    "GenerationFailure",
    "HostUnavailableError",
    "HostingClaimUnclearError",
    "HostingSitePendingError",
    "HostingSiteUnclearError",
    "HostingTarget",
    "IntakeService",
    "Measurement",
    "OtherSiteError",
    "PreviewInProgressError",
    "PreviewNotRecordedError",
    "PreviewRun",
    "PreviewService",
    "PreviewsBusyError",
    "PublishInProgressError",
    "PublishNotRecordedError",
    "PublishRun",
    "PublishService",
    "PublishUnresolvedError",
    "PublishesBusyError",
    "QueuedBuild",
    "QueuedPreview",
    "QueuedPublish",
    "RemovalInProgressError",
    "ReplayGenerator",
    "ScoreRow",
    "Scorecard",
    "SiteChange",
    "SiteGenerator",
    "SiteService",
    "SiteWithVersion",
    "SkeletonGenerator",
    "StepTime",
    "StillWorkingError",
    "TeamService",
    "TooManyUnknownPreviewsError",
    "Usage",
    "evaluate",
    "published_builds",
    "read_intake_version",
    "read_version",
    "score_site",
]

__version__ = "0.1.0"
