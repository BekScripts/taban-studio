"""Publish records: what each may say, where a publish stands, and what an answer proves."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import get_args
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from taban_domain import (
    FAILED_REASONS,
    NewActivity,
    NewPublish,
    NewPublishResult,
    Publish,
    PublishOutcome,
    PublishReason,
    PublishRecord,
    PublishResult,
    PublishSettlement,
    PublishState,
    SiteDeploy,
    judge_deploy,
    site_version_publish_accepted,
    site_version_publish_started,
    site_version_rollback_started,
)

pytestmark = pytest.mark.unit

NOW = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)
ID = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")
UNKNOWN_REASONS = sorted(set(get_args(PublishReason)) - FAILED_REASONS)


def _deploy(**changes: object) -> SiteDeploy:
    facts: dict[str, object] = {
        "deploy_id": "deploy-1",
        "site_id": "host-1",
        "state": "ready",
        "draft": False,
        "address": None,
        "live": True,
    }
    return SiteDeploy(**(facts | changes))  # type: ignore[arg-type]  # each case names real fields


PUBLISH_CASES = [
    ({}, ("ready", None)),
    ({"live": None}, ("ready", None)),
    ({"live": False}, ("unknown", "not_confirmed")),
]
ROLLBACK_CASES = [
    ({}, ("ready", None)),
    ({"live": None}, ("unknown", "not_confirmed")),
    ({"live": False}, ("unknown", "not_confirmed")),
]
SHARED_CASES = [
    ({"site_id": "host-2"}, ("unknown", "wrong_answer")),
    ({"site_id": "host-2", "state": "failed"}, ("unknown", "wrong_answer")),
    ({"deploy_id": "deploy-2"}, ("unknown", "wrong_answer")),
    ({"draft": True}, ("unknown", "wrong_answer")),
    ({"state": "pending"}, ("unknown", "still_working")),
    ({"state": "failed", "live": None}, ("failed", "host_failed")),
    ({"state": "failed", "live": True}, ("unknown", "wrong_answer")),
]


@pytest.mark.parametrize(("changes", "judged"), PUBLISH_CASES + SHARED_CASES)
def test_what_an_answer_proves_about_a_publish(
    changes: dict[str, object], judged: tuple[str, str | None]
) -> None:
    answer = _deploy(**changes)

    assert (
        judge_deploy(answer, host_site_id="host-1", deploy_id="deploy-1", rollback=False) == judged
    )


@pytest.mark.parametrize(("changes", "judged"), ROLLBACK_CASES + SHARED_CASES)
def test_what_an_answer_proves_about_a_rollback(
    changes: dict[str, object], judged: tuple[str, str | None]
) -> None:
    answer = _deploy(**changes)

    assert (
        judge_deploy(answer, host_site_id="host-1", deploy_id="deploy-1", rollback=True) == judged
    )


def test_a_deploy_just_made_has_no_id_to_match() -> None:
    assert judge_deploy(_deploy(), host_site_id="host-1", deploy_id=None, rollback=False) == (
        "ready",
        None,
    )


def _record(
    state: str | None = None, reason: str | None = None, outcome: PublishOutcome | None = None
) -> PublishRecord:
    publish = Publish(
        id=ID,
        site_id=ID,
        version_id=ID,
        build_id=ID,
        target="fake",
        requested_by=ID,
        requested_at=NOW,
    )
    result = (
        None
        if state is None
        else PublishResult.model_validate(
            {
                "publish_id": ID,
                "state": state,
                "reason": reason,
                "deploy_id": "deploy-1",
                "recorded_at": NOW,
            }
        )
    )
    settlement = (
        None
        if outcome is None
        else PublishSettlement(publish_id=ID, outcome=outcome, settled_by=ID, settled_at=NOW)
    )
    return PublishRecord(publish=publish, result=result, settlement=settlement)


@pytest.mark.parametrize(
    ("record", "state", "unsettled"),
    [
        (_record(), "pending", True),
        (_record("ready"), "ready", False),
        (_record("failed", "host_failed"), "failed", False),
        (_record("unknown", "unclear"), "unknown", True),
        (_record("unknown", "unclear", "ready"), "ready", False),
        (_record("unknown", "unclear", "failed"), "failed", False),
        (_record("unknown", "unclear", "accepted"), "unknown", False),
    ],
)
def test_where_a_publish_stands_and_whether_it_is_in_the_way(
    record: PublishRecord, state: PublishState, unsettled: bool
) -> None:
    assert (record.state, record.unsettled) == (state, unsettled)


@pytest.mark.parametrize(
    "values",
    [
        {"state": "ready"},
        {"state": "ready", "deploy_id": "d", "reason": "unclear"},
        {"state": "failed"},
        *({"state": "failed", "reason": reason} for reason in UNKNOWN_REASONS),
        *({"state": "unknown", "reason": reason} for reason in sorted(FAILED_REASONS)),
        {"state": "unknown", "reason": "something the host said"},
        {"state": "unknown", "reason": "unclear", "deploy_id": ""},
        {"state": "unknown", "reason": "unclear", "deploy_id": "x" * 201},
    ],
)
def test_a_result_that_contradicts_itself_is_refused(values: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        NewPublishResult.model_validate({"publish_id": ID} | values)


def test_a_rollback_never_creates_a_hosting_site() -> None:
    with pytest.raises(ValidationError, match="never creates a hosting site"):
        NewPublish(
            site_id=ID,
            version_id=ID,
            build_id=ID,
            target="fake",
            restores_id=uuid4(),
            hosting_name="fernbrook-1",
            requested_by=ID,
        )


@pytest.mark.parametrize(
    ("record", "kind"),
    [
        (site_version_publish_started, "site_version.publish_started"),
        (site_version_rollback_started, "site_version.rollback_started"),
        (site_version_publish_accepted, "site_version.publish_accepted"),
    ],
)
def test_each_publish_activity_names_the_publish_and_its_version(record: object, kind: str) -> None:
    assert callable(record)
    ids = {
        name: uuid4() for name in ("actor_id", "client_id", "site_id", "version_id", "publish_id")
    }

    entry = record(**ids)

    assert isinstance(entry, NewActivity)
    assert entry.kind == kind
    assert {name: getattr(entry, name) for name in ids} == ids
