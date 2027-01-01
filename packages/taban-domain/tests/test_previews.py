"""Preview records: what each may say, where a preview stands, and what an answer proves."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, get_args
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from taban_domain import (
    PREVIEW_FAILED_REASONS,
    REMOVAL_FAILED_REASONS,
    NewActivity,
    NewBuild,
    NewPreview,
    NewPreviewRemovalResult,
    NewPreviewResult,
    NewPreviewSettlement,
    Preview,
    PreviewReason,
    PreviewRecord,
    PreviewRemoval,
    PreviewRemovalRecord,
    PreviewRemovalResult,
    PreviewResult,
    PreviewSettlement,
    RemovalReason,
    SiteDeploy,
    judge_draft,
    site_version_preview_removal_started,
    site_version_preview_started,
)

pytestmark = pytest.mark.unit

NOW = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
ID = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")
ADDRESS = "https://deploy-1--fernbrook.example"
LIVE = "https://fernbrook.example"
UNKNOWN_REASONS = sorted(set(get_args(PreviewReason)) - PREVIEW_FAILED_REASONS)
UNPROVEN_REMOVALS = sorted(set(get_args(RemovalReason)) - REMOVAL_FAILED_REASONS)


def _deploy(**changes: object) -> SiteDeploy:
    facts: dict[str, object] = {
        "deploy_id": "deploy-1",
        "site_id": "host-1",
        "state": "ready",
        "draft": True,
        "address": ADDRESS,
        "live": False,
    }
    return SiteDeploy(**(facts | changes))  # type: ignore[arg-type]  # each case names real fields


WRONG = ("unknown", "wrong_answer", None)


@pytest.mark.parametrize(
    ("changes", "proves"),
    [
        ({}, ("ready", None, ADDRESS)),
        ({"live": None}, ("ready", None, ADDRESS)),
        ({"state": "pending"}, ("unknown", "still_working", None)),
        ({"state": "failed"}, ("failed", "host_failed", None)),
        ({"state": "failed", "address": None}, ("failed", "host_failed", None)),
        ({"site_id": "host-2"}, WRONG),
        ({"site_id": "host-2", "state": "failed"}, WRONG),
        ({"deploy_id": "deploy-2"}, WRONG),
        ({"draft": False}, WRONG),
        ({"draft": False, "state": "failed"}, WRONG),
        ({"live": True}, WRONG),
        ({"address": None}, WRONG),
        ({"address": ""}, WRONG),
        ({"address": "http://deploy-1--fernbrook.example"}, WRONG),
        ({"address": "https://"}, WRONG),
        ({"address": "https://user@deploy-1.example"}, WRONG),
        ({"address": "https://deploy-1.example/a b"}, WRONG),
        ({"address": "https://deploy-1.example/\n"}, WRONG),
        ({"address": "https://deploy-1.example:port"}, WRONG),
        ({"address": "https://[deploy-1"}, WRONG),
        ({"address": f"https://deploy-1.example/{'a' * 2000}"}, WRONG),
        ({"address": LIVE}, WRONG),
        ({"address": "https://FERNBROOK.example/page"}, WRONG),
    ],
)
def test_an_answer_proves_only_what_it_clearly_says(
    changes: dict[str, object], proves: tuple[str, str | None, str | None]
) -> None:
    judged = judge_draft(
        _deploy(**changes), host_site_id="host-1", live_address=LIVE, deploy_id="deploy-1"
    )

    assert judged == proves


def test_the_first_answer_names_the_deploy_itself() -> None:
    judged = judge_draft(
        _deploy(deploy_id="deploy-9"), host_site_id="host-1", live_address=LIVE, deploy_id=None
    )

    assert judged[0] == "ready"


@pytest.mark.parametrize(
    "facts",
    [
        {"state": "ready", "deploy_id": "d", "address": ADDRESS},
        {"state": "failed", "reason": "build_failed"},
        {"state": "failed", "reason": "host_failed", "deploy_id": "d"},
        *({"state": "unknown", "reason": reason} for reason in UNKNOWN_REASONS),
    ],
)
def test_a_consistent_result_is_accepted(facts: dict[str, Any]) -> None:
    assert NewPreviewResult(preview_id=ID, **facts).state == facts["state"]


@pytest.mark.parametrize(
    ("facts", "problem"),
    [
        ({"state": "ready", "address": ADDRESS}, "needs its deploy"),
        ({"state": "ready", "deploy_id": "d"}, "give the address exactly"),
        (
            {"state": "ready", "deploy_id": "d", "address": ADDRESS, "reason": "unclear"},
            "give a reason exactly",
        ),
        ({"state": "unknown"}, "give a reason exactly"),
        ({"state": "unknown", "reason": "unclear", "address": ADDRESS}, "give the address exactly"),
        ({"state": "failed", "reason": "build_failed", "address": ADDRESS}, "give the address"),
        ({"state": "ready", "deploy_id": "d", "address": "http://a.example"}, "string_pattern"),
        *(({"state": "failed", "reason": reason}, "exactly when") for reason in UNKNOWN_REASONS),
        *(
            ({"state": "unknown", "reason": reason}, "exactly when")
            for reason in sorted(PREVIEW_FAILED_REASONS)
        ),
    ],
)
def test_an_inconsistent_result_is_refused(facts: dict[str, Any], problem: str) -> None:
    with pytest.raises(ValidationError) as caught:
        NewPreviewResult(preview_id=ID, **facts)

    assert problem in f"{caught.value} {[error['type'] for error in caught.value.errors()]}"


@pytest.mark.parametrize(
    ("outcome", "address", "valid"),
    [
        ("ready", ADDRESS, True),
        ("failed", None, True),
        ("ready", None, False),
        ("failed", ADDRESS, False),
    ],
)
def test_a_settlement_has_an_address_exactly_when_it_is_ready(
    outcome: str, address: str | None, valid: bool
) -> None:
    facts: dict[str, Any] = {"preview_id": ID, "outcome": outcome, "address": address}
    if valid:
        assert NewPreviewSettlement(**facts, settled_by=ID).address == address
    else:
        with pytest.raises(ValidationError, match="give the address exactly"):
            NewPreviewSettlement(**facts, settled_by=ID)


@pytest.mark.parametrize(
    ("state", "reason", "valid"),
    [
        ("removed", None, True),
        ("removed", "unclear", False),
        ("failed", None, False),
        ("unknown", None, False),
        *(("failed", reason, True) for reason in sorted(REMOVAL_FAILED_REASONS)),
        *(("unknown", reason, False) for reason in sorted(REMOVAL_FAILED_REASONS)),
        *(("unknown", reason, True) for reason in UNPROVEN_REMOVALS),
        *(("failed", reason, False) for reason in UNPROVEN_REMOVALS),
    ],
)
def test_a_removal_result_says_only_what_its_reason_proves(
    state: Any, reason: Any, valid: bool
) -> None:
    if valid:
        assert NewPreviewRemovalResult(removal_id=ID, state=state, reason=reason).state == state
    else:
        with pytest.raises(ValidationError):
            NewPreviewRemovalResult(removal_id=ID, state=state, reason=reason)


PREVIEW = Preview(
    id=ID,
    site_id=ID,
    version_id=ID,
    build_id=ID,
    target="fake",
    requested_by=ID,
    requested_at=NOW,
)
READY = PreviewResult(
    preview_id=ID, state="ready", deploy_id="deploy-1", address=ADDRESS, recorded_at=NOW
)
UNKNOWN = PreviewResult(
    preview_id=ID, state="unknown", reason="unclear", deploy_id="deploy-1", recorded_at=NOW
)


def _removal(result: NewPreviewRemovalResult | None) -> PreviewRemovalRecord:
    return PreviewRemovalRecord(
        removal=PreviewRemoval(id=ID, preview_id=ID, requested_by=ID, requested_at=NOW),
        result=None
        if result is None
        else PreviewRemovalResult(**result.model_dump(), recorded_at=NOW),
    )


REMOVED = _removal(NewPreviewRemovalResult(removal_id=ID, state="removed"))
STILL_THERE = _removal(
    NewPreviewRemovalResult(removal_id=ID, state="unknown", reason="still_there")
)
SETTLED = PreviewSettlement(
    preview_id=ID, outcome="ready", address=ADDRESS, settled_by=ID, settled_at=NOW
)


@pytest.mark.parametrize(
    ("record", "state", "address", "removed"),
    [
        (PreviewRecord(preview=PREVIEW), "pending", None, False),
        (PreviewRecord(preview=PREVIEW, result=READY), "ready", ADDRESS, False),
        (PreviewRecord(preview=PREVIEW, result=UNKNOWN), "unknown", None, False),
        (
            PreviewRecord(preview=PREVIEW, result=UNKNOWN, settlement=SETTLED),
            "ready",
            ADDRESS,
            False,
        ),
        (PreviewRecord(preview=PREVIEW, result=READY, removal=REMOVED), "ready", None, True),
        (
            PreviewRecord(preview=PREVIEW, result=READY, removal=STILL_THERE),
            "ready",
            ADDRESS,
            False,
        ),
        (
            PreviewRecord(preview=PREVIEW, result=READY, removal=_removal(None)),
            "ready",
            ADDRESS,
            False,
        ),
    ],
)
def test_an_address_is_given_only_while_the_link_can_be_opened(
    record: PreviewRecord, state: str, address: str | None, removed: bool
) -> None:
    assert (record.state, record.address, record.removed) == (state, address, removed)


def test_a_removal_is_pending_until_it_has_a_result() -> None:
    assert (_removal(None).state, REMOVED.state) == ("pending", "removed")


def test_only_a_preview_build_can_be_for_a_link() -> None:
    facts: dict[str, Any] = {"site_id": ID, "version_id": ID, "year": 2026, "requested_by": ID}

    assert NewBuild(**facts, mode="preview", preview_link=True).preview_link
    assert not NewBuild(**facts, mode="preview").preview_link
    with pytest.raises(ValidationError, match="only a preview build"):
        NewBuild(**facts, mode="publish", base_url="https://a.example", preview_link=True)


def test_a_hosting_name_is_kept_only_within_its_limit() -> None:
    facts = PREVIEW.model_dump(exclude={"id", "requested_at", "hosting_name"})

    assert NewPreview(**facts, hosting_name="a-1").hosting_name == "a-1"
    with pytest.raises(ValidationError):
        NewPreview(**facts, hosting_name="a" * 64)


def test_activity_entries_name_the_preview_and_what_it_is_of() -> None:
    ids = {name: uuid4() for name in ("client_id", "site_id", "version_id", "preview_id")}
    build_id = uuid4()

    started = site_version_preview_started(actor_id=ID, build_id=build_id, **ids)
    removing = site_version_preview_removal_started(actor_id=ID, **ids)

    assert started.model_dump(exclude_none=True) == {
        "kind": "site_version.preview_started",
        "actor_id": ID,
        "build_id": build_id,
        **ids,
    }
    assert removing.model_dump(exclude_none=True) == {
        "kind": "site_version.preview_removal_started",
        "actor_id": ID,
        **ids,
    }


def test_an_entry_about_a_preview_must_name_it() -> None:
    with pytest.raises(ValidationError):
        NewActivity(
            kind="site_version.preview_started",
            actor_id=ID,
            client_id=ID,
            site_id=ID,
            version_id=ID,
            build_id=ID,
        )
