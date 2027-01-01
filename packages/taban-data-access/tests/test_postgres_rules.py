# ruff: noqa: S608 — every statement here is a fixed string written for the test, with no input.
"""The rules the database itself enforces, and what errors may say."""

from __future__ import annotations

import secrets
import traceback
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

import pytest
from local_postgres import free_port
from psycopg import sql
from sqlalchemy import exc as sa_exc
from sqlalchemy import text

from taban_data_access import (
    DatabaseConfig,
    PostgresStore,
    app_role_problems,
    create_database_engine,
)
from taban_domain import (
    Client,
    NewBuild,
    NewBuildResult,
    NewClient,
    NewHostingRecord,
    NewPreview,
    NewPreviewRemoval,
    NewPreviewRemovalResult,
    NewPreviewResult,
    NewPreviewSettlement,
    NewPublish,
    NewPublishResult,
    NewPublishSettlement,
    Site,
    StoreError,
    StoreUnavailableError,
    client_created,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncEngine

    from postgres_fixtures import Database, RunPostgres

pytestmark = pytest.mark.integration


@pytest.fixture
async def version(store: PostgresStore, site: Site, member: UUID) -> UUID:
    """A saved version, with its activity entry."""
    async with store.transaction() as tx:
        saved = await tx.versions.add(
            site.id,
            number=1,
            site_file={"schema_version": 2},
            schema_version=2,
            note=None,
            saved_by=member,
        )
        await tx.sites.set_current_version(site.id, saved.id)
    return saved.id


@pytest.fixture
async def intake_version(store: PostgresStore, client: Client, member: UUID) -> UUID:
    """A saved intake version, the client's current one."""
    async with store.transaction() as tx:
        saved = await tx.intakes.add(
            client.id, number=1, intake={"format_version": 1}, format_version=1, saved_by=member
        )
        await tx.clients.set_current_intake(client.id, saved.id)
    return saved.id


@pytest.fixture
async def build(store: PostgresStore, site: Site, version: UUID, member: UUID) -> UUID:
    """A build of the version, with its result."""
    async with store.transaction() as tx:
        added = await tx.builds.add(
            NewBuild(
                site_id=site.id, version_id=version, mode="preview", year=2026, requested_by=member
            )
        )
        await tx.builds.finish(NewBuildResult(build_id=added.id, outcome="refused"))
    return added.id


async def _refusal(engine: AsyncEngine, statement: str, **values: object) -> str:
    """Run a statement that must fail, and return PostgreSQL's message."""
    with pytest.raises(sa_exc.DBAPIError) as caught:
        async with engine.begin() as connection:
            await connection.execute(text(statement), values)
    return str(caught.value.orig)


@pytest.fixture
async def publish(
    store: PostgresStore, site: Site, version: UUID, build: UUID, member: UUID
) -> UUID:
    """A publish of the version on the client's hosting site, ended unknown and settled."""
    async with store.transaction() as tx:
        await tx.publishes.add_hosting(
            NewHostingRecord(
                client_id=site.client_id,
                site_id=site.id,
                target="fake",
                host_site_id="host-1",
                address="https://host-1.example",
            )
        )
        added = await tx.publishes.add(
            NewPublish(
                site_id=site.id,
                version_id=version,
                build_id=build,
                target="fake",
                requested_by=member,
            )
        )
        await tx.publishes.finish(
            NewPublishResult(publish_id=added.id, state="unknown", reason="unclear")
        )
        await tx.publishes.settle(
            NewPublishSettlement(publish_id=added.id, outcome="accepted", settled_by=member)
        )
    return added.id


@pytest.fixture
async def preview(
    store: PostgresStore, site: Site, version: UUID, publish: UUID, member: UUID
) -> UUID:
    """A preview that ended unknown, was settled, and was then removed."""
    async with store.transaction() as tx:
        build = await tx.builds.add(
            NewBuild(
                site_id=site.id,
                version_id=version,
                mode="preview",
                year=2026,
                requested_by=member,
                preview_link=True,
            )
        )
        added = await tx.previews.add(
            NewPreview(
                site_id=site.id,
                version_id=version,
                build_id=build.id,
                target="fake",
                requested_by=member,
            )
        )
        await tx.previews.finish(
            NewPreviewResult(
                preview_id=added.id, state="unknown", reason="unclear", deploy_id="deploy-1"
            )
        )
        await tx.previews.settle(
            NewPreviewSettlement(
                preview_id=added.id,
                outcome="ready",
                address="https://deploy-1.example",
                settled_by=member,
            )
        )
        removal = await tx.previews.add_removal(
            NewPreviewRemoval(preview_id=added.id, requested_by=member)
        )
        await tx.previews.finish_removal(
            NewPreviewRemovalResult(removal_id=removal.id, state="removed")
        )
    return added.id


# Append-only: the app role is refused by its grants, the owner by the triggers.

CHANGES = [
    "UPDATE taban.site_versions SET note = 'changed'",
    "DELETE FROM taban.site_versions",
    "TRUNCATE taban.site_versions CASCADE",
    "UPDATE taban.intake_versions SET number = 2",
    "DELETE FROM taban.intake_versions",
    "TRUNCATE taban.intake_versions CASCADE",
    "UPDATE taban.activity SET kind = 'changed'",
    "DELETE FROM taban.activity",
    "TRUNCATE taban.activity",
    "UPDATE taban.builds SET year = 2030",
    "DELETE FROM taban.builds",
    "TRUNCATE taban.builds CASCADE",
    "UPDATE taban.build_results SET log = 'changed'",
    "DELETE FROM taban.build_results",
    "TRUNCATE taban.build_results",
    "UPDATE taban.hosting_sites SET host_site_id = 'changed'",
    "DELETE FROM taban.hosting_sites",
    "TRUNCATE taban.hosting_sites",
    "UPDATE taban.publishes SET target = 'changed'",
    "DELETE FROM taban.publishes",
    "TRUNCATE taban.publishes CASCADE",
    "UPDATE taban.publish_results SET state = 'failed'",
    "DELETE FROM taban.publish_results",
    "TRUNCATE taban.publish_results CASCADE",
    "UPDATE taban.publish_settlements SET outcome = 'ready'",
    "DELETE FROM taban.publish_settlements",
    "TRUNCATE taban.publish_settlements",
    "UPDATE taban.previews SET target = 'changed'",
    "DELETE FROM taban.previews",
    "TRUNCATE taban.previews CASCADE",
    "UPDATE taban.preview_results SET state = 'failed'",
    "DELETE FROM taban.preview_results",
    "TRUNCATE taban.preview_results CASCADE",
    "UPDATE taban.preview_settlements SET outcome = 'failed'",
    "DELETE FROM taban.preview_settlements",
    "TRUNCATE taban.preview_settlements",
    "UPDATE taban.preview_removals SET requested_at = now()",
    "DELETE FROM taban.preview_removals",
    "TRUNCATE taban.preview_removals CASCADE",
    "UPDATE taban.preview_removal_results SET state = 'removed'",
    "DELETE FROM taban.preview_removal_results",
    "TRUNCATE taban.preview_removal_results",
]


@pytest.mark.parametrize("statement", CHANGES)
async def test_the_app_role_cannot_change_an_append_only_table(
    app_engine: AsyncEngine, intake_version: UUID, preview: UUID, statement: str
) -> None:
    message = await _refusal(app_engine, statement)

    assert "permission denied" in message


@pytest.mark.parametrize("statement", CHANGES)
async def test_even_the_owner_cannot_change_an_append_only_table(
    owner_engine: AsyncEngine,
    store: PostgresStore,
    client: Client,
    member: UUID,
    version: UUID,
    intake_version: UUID,
    preview: UUID,
    statement: str,
) -> None:

    async with store.transaction() as tx:
        await tx.activity.record(client_created(actor_id=member, client_id=client.id))

    message = await _refusal(owner_engine, statement)

    assert "is append-only" in message


@pytest.mark.parametrize("table", ["clients", "sites", "assets", "team_members"])
async def test_the_app_role_can_delete_nothing(app_engine: AsyncEngine, table: str) -> None:
    message = await _refusal(app_engine, f"DELETE FROM taban.{table}")

    assert "permission denied" in message


# Every CHECK and key, violated once, as the app role.

CLIENT = "(SELECT id FROM taban.clients LIMIT 1)"
SITE = "(SELECT id FROM taban.sites LIMIT 1)"
MEMBER = "(SELECT user_id FROM taban.team_members LIMIT 1)"
VERSION = "(SELECT id FROM taban.site_versions LIMIT 1)"
# A CHECK is tested before any key, so a CHECK's row may name a build that
# does not exist.
BUILD = "INSERT INTO taban.builds (site_id, version_id, mode, base_url, year, requested_by) VALUES "
RESULT = (
    "INSERT INTO taban.build_results "
    "(build_id, outcome, failure, reasons, log, output_hash, file_count, output_bytes) VALUES "
    "(gen_random_uuid(), "
)
HASH = "'" + "0" * 64 + "'"

HOSTING = (
    "INSERT INTO taban.hosting_sites (client_id, site_id, target, host_site_id, address) VALUES "
)
PUBLISH = (
    "INSERT INTO taban.publishes "
    "(site_id, version_id, build_id, target, requested_by, id, restores_id, hosting_name) VALUES "
)
NEW_ID = "gen_random_uuid()"
FIXED_ID = "'00000000-0000-4000-8000-000000000001'"
PUBLISH_RESULT = (
    f"INSERT INTO taban.publish_results (publish_id, state, reason, deploy_id) VALUES ({NEW_ID}, "
)
SETTLEMENT = (
    "INSERT INTO taban.publish_settlements (publish_id, result_state, outcome, settled_by) VALUES "
)
PREVIEW = (
    "INSERT INTO taban.previews "
    "(site_id, version_id, build_id, target, requested_by, hosting_name) VALUES "
)
PREVIEW_RESULT = (
    "INSERT INTO taban.preview_results (preview_id, state, reason, deploy_id, address) VALUES "
    f"({NEW_ID}, "
)
PREVIEW_SETTLEMENT = (
    "INSERT INTO taban.preview_settlements "
    "(preview_id, result_state, outcome, address, settled_by) VALUES "
)
REMOVAL_RESULT = (
    f"INSERT INTO taban.preview_removal_results (removal_id, state, reason) VALUES ({NEW_ID}, "
)
SHOWN = "'https://d.example'"

VIOLATIONS = [
    (
        "INSERT INTO taban.builds "
        "(site_id, version_id, mode, base_url, year, requested_by, preview_link) VALUES "
        f"({SITE}, {VERSION}, 'publish', 'https://a.example', 2026, {MEMBER}, true)",
        "ck_builds_preview_link_mode",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, preview_id) VALUES "
        f"({MEMBER}, 'site_version.preview_started', {NEW_ID})",
        "ck_activity_preview_has_site",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, site_id, version_id, preview_id) "
        f"VALUES ({MEMBER}, 'site_version.preview_started', {CLIENT}, {SITE}, {VERSION}, {NEW_ID})",
        "fk_activity_site_id_preview_id",
    ),
    (f"{PREVIEW}({SITE}, {VERSION}, {NEW_ID}, 'FAKE', {MEMBER}, NULL)", "ck_previews_target"),
    (
        f"{PREVIEW}({SITE}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, '')",
        "ck_previews_hosting_name_length",
    ),
    (
        f"{PREVIEW}({NEW_ID}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, NULL)",
        "fk_previews_site_id_version_id",
    ),
    (
        f"{PREVIEW}({SITE}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, NULL)",
        "fk_previews_version_id_build_id",
    ),
    (f"{PREVIEW_RESULT}'done', 'unclear', NULL, NULL)", "ck_preview_results_state"),
    (f"{PREVIEW_RESULT}'ready', 'unclear', 'd', {SHOWN})", "ck_preview_results_reason"),
    (f"{PREVIEW_RESULT}'unknown', NULL, 'd', NULL)", "ck_preview_results_reason"),
    (f"{PREVIEW_RESULT}'failed', NULL, NULL, NULL)", "ck_preview_results_reason"),
    (f"{PREVIEW_RESULT}'ready', NULL, NULL, {SHOWN})", "ck_preview_results_ready_has_deploy"),
    (f"{PREVIEW_RESULT}'ready', NULL, 'd', NULL)", "ck_preview_results_ready_has_address"),
    (
        f"{PREVIEW_RESULT}'unknown', 'unclear', 'd', {SHOWN})",
        "ck_preview_results_ready_has_address",
    ),
    (f"{PREVIEW_RESULT}'ready', NULL, 'd', 'http://d.example')", "ck_preview_results_address"),
    (f"{PREVIEW_RESULT}'ready', NULL, 'd', 'https://')", "ck_preview_results_address"),
    (
        f"{PREVIEW_RESULT}'ready', NULL, 'd', 'https://' || repeat('a', 2000))",
        "ck_preview_results_address",
    ),
    (f"{PREVIEW_RESULT}'unknown', 'unclear', '', NULL)", "ck_preview_results_deploy_id_length"),
    (f"{PREVIEW_RESULT}'unknown', 'unclear', NULL, NULL)", "fk_preview_results_preview_id"),
    (
        f"{PREVIEW_SETTLEMENT}({NEW_ID}, 'ready', 'failed', NULL, {MEMBER})",
        "ck_preview_settlements_result_state",
    ),
    (
        f"{PREVIEW_SETTLEMENT}({NEW_ID}, 'unknown', 'accepted', NULL, {MEMBER})",
        "ck_preview_settlements_outcome",
    ),
    (
        f"{PREVIEW_SETTLEMENT}({NEW_ID}, 'unknown', 'ready', NULL, {MEMBER})",
        "ck_preview_settlements_ready_has_address",
    ),
    (
        f"{PREVIEW_SETTLEMENT}({NEW_ID}, 'unknown', 'failed', {SHOWN}, {MEMBER})",
        "ck_preview_settlements_ready_has_address",
    ),
    (
        f"{PREVIEW_SETTLEMENT}({NEW_ID}, 'unknown', 'ready', 'ftp://d.example', {MEMBER})",
        "ck_preview_settlements_address",
    ),
    (
        f"{PREVIEW_SETTLEMENT}({NEW_ID}, 'unknown', 'failed', NULL, {MEMBER})",
        "fk_preview_settlements_preview_id_result_state",
    ),
    (
        "INSERT INTO taban.preview_removals (preview_id, requested_by) VALUES "
        f"({NEW_ID}, {MEMBER})",
        "fk_preview_removals_preview_id",
    ),
    (f"{REMOVAL_RESULT}'done', 'unclear')", "ck_preview_removal_results_state"),
    (f"{REMOVAL_RESULT}'removed', 'unclear')", "ck_preview_removal_results_reason"),
    (f"{REMOVAL_RESULT}'unknown', NULL)", "ck_preview_removal_results_reason"),
    (f"{REMOVAL_RESULT}'removed', NULL)", "fk_preview_removal_results_removal_id"),
    (
        "INSERT INTO taban.team_members (user_id, email, role) VALUES "
        "(gen_random_uuid(), 'Ops@Taban.Example', 'member')",
        "ck_team_members_email",
    ),
    (
        "INSERT INTO taban.team_members (user_id, email, role) VALUES "
        "(gen_random_uuid(), 'ops@taban.example', 'owner')",
        "ck_team_members_role",
    ),
    (
        f"UPDATE taban.team_members SET removed_at = added_at - interval '1 day' "
        f"WHERE user_id = {MEMBER}",
        "ck_team_members_removed_after_added",
    ),
    (
        "INSERT INTO taban.clients (name, business_kind) VALUES ('', 'trade')",
        "ck_clients_name_length",
    ),
    (
        "INSERT INTO taban.clients (name, business_kind, contact_name) VALUES ('A', 'trade', '')",
        "ck_clients_contact_name_length",
    ),
    (
        "INSERT INTO taban.clients (name, business_kind, email) VALUES ('A', 'trade', 'a')",
        "ck_clients_email_length",
    ),
    (
        "INSERT INTO taban.clients (name, business_kind, phone) VALUES ('A', 'trade', '+1')",
        "ck_clients_phone_length",
    ),
    (
        "INSERT INTO taban.clients (name, business_kind, notes) "
        "VALUES ('A', 'trade', repeat('x', 10001))",
        "ck_clients_notes_length",
    ),
    (
        "INSERT INTO taban.clients (name, business_kind, status) VALUES ('A', 'trade', 'gone')",
        "ck_clients_status",
    ),
    (
        "INSERT INTO taban.sites (client_id, name) VALUES (gen_random_uuid(), 'A')",
        "fk_sites_client_id",
    ),
    (f"INSERT INTO taban.sites (client_id, name) VALUES ({CLIENT}, '')", "ck_sites_name_length"),
    (
        "INSERT INTO taban.site_versions (site_id, number, schema_version, site_file, saved_by) "
        f"VALUES ({SITE}, 0, 2, '{{\"schema_version\": 2}}', {MEMBER})",
        "ck_site_versions_number_positive",
    ),
    (
        "INSERT INTO taban.site_versions (site_id, number, schema_version, site_file, saved_by) "
        f"VALUES ({SITE}, 9, 0, '{{\"schema_version\": 0}}', {MEMBER})",
        "ck_site_versions_schema_version_positive",
    ),
    (
        "INSERT INTO taban.site_versions (site_id, number, schema_version, site_file, saved_by) "
        f"VALUES ({SITE}, 9, 2, '[2]', {MEMBER})",
        "ck_site_versions_site_file_matches_schema_version",
    ),
    (
        "INSERT INTO taban.site_versions (site_id, number, schema_version, site_file, saved_by) "
        f"VALUES ({SITE}, 9, 2, '{{\"pages\": []}}', {MEMBER})",
        "ck_site_versions_site_file_matches_schema_version",
    ),
    (
        "INSERT INTO taban.site_versions "
        "(site_id, number, schema_version, site_file, saved_by, note) "
        f"VALUES ({SITE}, 9, 2, '{{\"schema_version\": 2}}', {MEMBER}, repeat('x', 501))",
        "ck_site_versions_note_length",
    ),
    (
        "INSERT INTO taban.site_versions (site_id, number, schema_version, site_file, saved_by) "
        f"VALUES ({SITE}, 9, 2, '{{\"schema_version\": 2}}', gen_random_uuid())",
        "fk_site_versions_saved_by",
    ),
    (
        "INSERT INTO taban.intake_versions (client_id, number, format_version, intake, saved_by) "
        f"VALUES (gen_random_uuid(), 1, 1, '{{\"format_version\": 1}}', {MEMBER})",
        "fk_intake_versions_client_id",
    ),
    (
        "INSERT INTO taban.intake_versions (client_id, number, format_version, intake, saved_by) "
        f"VALUES ({CLIENT}, 0, 1, '{{\"format_version\": 1}}', {MEMBER})",
        "ck_intake_versions_number_positive",
    ),
    (
        "INSERT INTO taban.intake_versions (client_id, number, format_version, intake, saved_by) "
        f"VALUES ({CLIENT}, 9, 0, '{{\"format_version\": 0}}', {MEMBER})",
        "ck_intake_versions_format_version_positive",
    ),
    (
        "INSERT INTO taban.intake_versions (client_id, number, format_version, intake, saved_by) "
        f"VALUES ({CLIENT}, 9, 1, '[1]', {MEMBER})",
        "ck_intake_versions_intake_matches_format_version",
    ),
    (
        "INSERT INTO taban.intake_versions (client_id, number, format_version, intake, saved_by) "
        f"VALUES ({CLIENT}, 9, 1, '{{\"notes\": null}}', {MEMBER})",
        "ck_intake_versions_intake_matches_format_version",
    ),
    (
        "INSERT INTO taban.intake_versions (client_id, number, format_version, intake, saved_by) "
        f"VALUES ({CLIENT}, 9, 1, '{{\"format_version\": 1}}', gen_random_uuid())",
        "fk_intake_versions_saved_by",
    ),
    (
        f"UPDATE taban.clients SET current_intake_version_id = gen_random_uuid() "
        f"WHERE id = {CLIENT}",
        "fk_clients_id_current_intake_version_id",
    ),
    (
        "INSERT INTO taban.assets (client_id, storage_key, kind, content_type, size_bytes, "
        f"created_by) VALUES ({CLIENT}, '', 'image', 'image/png', 1, {MEMBER})",
        "ck_assets_storage_key_length",
    ),
    (
        "INSERT INTO taban.assets (client_id, storage_key, kind, content_type, size_bytes, "
        f"created_by) VALUES ({CLIENT}, 'a.pdf', 'document', 'document/pdf', 1, {MEMBER})",
        "ck_assets_kind",
    ),
    (
        "INSERT INTO taban.assets (client_id, storage_key, kind, content_type, size_bytes, "
        f"created_by) VALUES ({CLIENT}, 'a.png', 'video', 'image/png', 1, {MEMBER})",
        "ck_assets_content_type_matches_kind",
    ),
    (
        "INSERT INTO taban.assets (client_id, storage_key, kind, content_type, size_bytes, "
        f"created_by) VALUES ({CLIENT}, 'a.png', 'image', 'image/png', 0, {MEMBER})",
        "ck_assets_size_positive",
    ),
    (
        "INSERT INTO taban.assets (client_id, storage_key, kind, content_type, size_bytes, "
        f"width, created_by) VALUES ({CLIENT}, 'a.png', 'image', 'image/png', 1, 800, {MEMBER})",
        "ck_assets_dimensions",
    ),
    (
        "INSERT INTO taban.assets (client_id, storage_key, kind, content_type, size_bytes, "
        f"width, height, created_by) VALUES ({CLIENT}, 'b.png', 'image', 'image/png', 1, 0, 0, "
        f"{MEMBER})",
        "ck_assets_dimensions",
    ),
    (
        f"INSERT INTO taban.activity (actor_id, kind) VALUES ({MEMBER}, 'client.created')",
        "ck_activity_subject",
    ),
    (
        f"INSERT INTO taban.activity (kind, client_id) VALUES ('client.created', {CLIENT})",
        "ck_activity_actor",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, site_id) VALUES "
        f"({MEMBER}, 'site.created', {SITE})",
        "ck_activity_site_has_client",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, version_id) VALUES "
        f"({MEMBER}, 'site_version.saved', {CLIENT}, gen_random_uuid())",
        "ck_activity_version_has_site",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, site_id, version_id) VALUES "
        f"({MEMBER}, 'site_version.saved', {CLIENT}, {SITE}, gen_random_uuid())",
        "fk_activity_site_id_version_id",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, intake_version_id) VALUES "
        f"({MEMBER}, 'intake.saved', gen_random_uuid())",
        "ck_activity_intake_has_client",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, intake_version_id) VALUES "
        f"({MEMBER}, 'intake.saved', {CLIENT}, gen_random_uuid())",
        "fk_activity_client_id_intake_version_id",
    ),
    (
        f"{BUILD}({SITE}, {VERSION}, 'draft', 'https://a.example', 2026, {MEMBER})",
        "ck_builds_mode",
    ),
    (
        f"{BUILD}({SITE}, {VERSION}, 'publish', 'http://a.example', 2026, {MEMBER})",
        "ck_builds_publish_base_url",
    ),
    (
        f"{BUILD}({SITE}, {VERSION}, 'publish', NULL, 2026, {MEMBER})",
        "ck_builds_publish_base_url",
    ),
    (
        f"{BUILD}({SITE}, {VERSION}, 'preview', '', 2026, {MEMBER})",
        "ck_builds_base_url_length",
    ),
    (
        f"{BUILD}({SITE}, {VERSION}, 'preview', NULL, 1999, {MEMBER})",
        "ck_builds_year",
    ),
    (
        f"{BUILD}({SITE}, gen_random_uuid(), 'preview', NULL, 2026, {MEMBER})",
        "fk_builds_site_id_version_id",
    ),
    (
        f"{BUILD}({SITE}, {VERSION}, 'preview', NULL, 2026, gen_random_uuid())",
        "fk_builds_requested_by",
    ),
    (
        f"{RESULT}'done', NULL, '[]', '', NULL, NULL, NULL)",
        "ck_build_results_outcome",
    ),
    (
        f"{RESULT}'failed', NULL, '[]', '', NULL, NULL, NULL)",
        "ck_build_results_failure",
    ),
    (
        f"{RESULT}'refused', 'timed_out', '[]', '', NULL, NULL, NULL)",
        "ck_build_results_failure",
    ),
    (
        f"{RESULT}'refused', NULL, '{{}}', '', NULL, NULL, NULL)",
        "ck_build_results_reasons",
    ),
    (
        f"{RESULT}'refused', NULL, '[]', repeat('x', 65537), NULL, NULL, NULL)",
        "ck_build_results_log_length",
    ),
    (
        f"{RESULT}'succeeded', NULL, '[]', '', NULL, NULL, NULL)",
        "ck_build_results_output",
    ),
    (
        f"{RESULT}'succeeded', NULL, '[]', '', 'not-a-hash', 1, 1)",
        "ck_build_results_output_hash",
    ),
    (
        f"{RESULT}'succeeded', NULL, '[]', '', {HASH}, NULL, 1)",
        "ck_build_results_output_size",
    ),
    (
        f"{RESULT}'succeeded', NULL, '[]', '', {HASH}, 0, 1)",
        "ck_build_results_output_size",
    ),
    (
        f"{RESULT}'refused', NULL, '[]', '', NULL, NULL, NULL)",
        "fk_build_results_build_id",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, build_id) VALUES "
        f"({MEMBER}, 'site_version.build_started', {CLIENT}, gen_random_uuid())",
        "ck_activity_build_has_version",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, site_id, version_id, build_id) "
        f"VALUES ({MEMBER}, 'site_version.build_started', {CLIENT}, {SITE}, {VERSION}, "
        "gen_random_uuid())",
        "fk_activity_version_id_build_id",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, publish_id) VALUES "
        f"({MEMBER}, 'site_version.publish_started', {NEW_ID})",
        "ck_activity_publish_has_site",
    ),
    (
        "INSERT INTO taban.activity (actor_id, kind, client_id, site_id, version_id, publish_id) "
        f"VALUES ({MEMBER}, 'site_version.publish_started', {CLIENT}, {SITE}, {VERSION}, {NEW_ID})",
        "fk_activity_site_id_publish_id",
    ),
    (
        f"{HOSTING}({CLIENT}, {SITE}, 'Fake Host', 'h', 'https://h.example')",
        "ck_hosting_sites_target",
    ),
    (
        f"{HOSTING}({CLIENT}, {SITE}, 'fake', '', 'https://h.example')",
        "ck_hosting_sites_host_site_id_length",
    ),
    (
        f"{HOSTING}({CLIENT}, {SITE}, 'fake', 'h', 'http://h.example')",
        "ck_hosting_sites_address",
    ),
    (
        f"{HOSTING}({NEW_ID}, {SITE}, 'fake', 'h', 'https://h.example')",
        "fk_hosting_sites_site_id_client_id",
    ),
    (
        f"{HOSTING}({CLIENT}, {SITE}, 'fake', 'h', 'https://h.example'), "
        f"({CLIENT}, {SITE}, 'fake', 'i', 'https://i.example')",
        "uq_hosting_sites_client_id_target",
    ),
    (
        f"{PUBLISH}({SITE}, {VERSION}, {NEW_ID}, 'FAKE', {MEMBER}, {NEW_ID}, NULL, NULL)",
        "ck_publishes_target",
    ),
    (
        f"{PUBLISH}({SITE}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, {NEW_ID}, NULL, '')",
        "ck_publishes_hosting_name_length",
    ),
    (
        f"{PUBLISH}({SITE}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, {NEW_ID}, {NEW_ID}, 'a-1')",
        "ck_publishes_rollback",
    ),
    (
        f"{PUBLISH}({SITE}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, {FIXED_ID}, {FIXED_ID}, NULL)",
        "ck_publishes_rollback",
    ),
    (
        f"{PUBLISH}({SITE}, {VERSION}, {NEW_ID}, 'fake', {MEMBER}, {NEW_ID}, NULL, NULL)",
        "fk_publishes_version_id_build_id",
    ),
    (
        f"{PUBLISH_RESULT}'done', 'unclear', NULL)",
        "ck_publish_results_state",
    ),
    (
        f"{PUBLISH_RESULT}'ready', 'unclear', 'd')",
        "ck_publish_results_reason",
    ),
    (
        f"{PUBLISH_RESULT}'unknown', NULL, NULL)",
        "ck_publish_results_reason",
    ),
    (
        f"{PUBLISH_RESULT}'ready', NULL, NULL)",
        "ck_publish_results_ready_has_deploy",
    ),
    (
        f"{PUBLISH_RESULT}'unknown', 'unclear', '')",
        "ck_publish_results_deploy_id_length",
    ),
    (
        f"{PUBLISH_RESULT}'unknown', 'unclear', NULL)",
        "fk_publish_results_publish_id",
    ),
    (
        f"{SETTLEMENT}({NEW_ID}, 'ready', 'accepted', {MEMBER})",
        "ck_publish_settlements_result_state",
    ),
    (
        f"{SETTLEMENT}({NEW_ID}, 'unknown', 'unknown', {MEMBER})",
        "ck_publish_settlements_outcome",
    ),
    (
        f"{SETTLEMENT}({NEW_ID}, 'unknown', 'accepted', {MEMBER})",
        "fk_publish_settlements_publish_id_result_state",
    ),
]


@pytest.mark.parametrize(("statement", "constraint"), VIOLATIONS)
async def test_the_database_refuses_a_row_that_breaks_a_rule(
    app_engine: AsyncEngine,
    site: Site,
    version: UUID,
    member: UUID,
    statement: str,
    constraint: str,
) -> None:
    with pytest.raises(sa_exc.IntegrityError) as caught:
        async with app_engine.begin() as connection:
            await connection.execute(text(statement))

    assert caught.value.orig is not None
    assert caught.value.orig.diag.constraint_name == constraint  # type: ignore[attr-defined]  # psycopg's error


# What errors may say


async def test_a_refused_row_is_never_quoted_in_the_error(store: PostgresStore) -> None:
    # Built without validation, so only the database can refuse it.
    bad = NewClient.model_construct(
        name="Fernbrook Gutters " + "x" * 300,
        business_kind="trade",
        contact_name="Rowan Fictional",
        email="rowan@fernbrook.example",
        phone="+15555550123",
        notes=None,
        status="lead",
    )

    with pytest.raises(StoreError, match="ck_clients_name_length") as caught:
        async with store.transaction() as tx:
            await tx.clients.add(bad)

    shown = "".join(traceback.format_exception(caught.value))
    for value in ("Fernbrook", "Rowan", "rowan@fernbrook.example", "+15555550123"):
        assert value not in shown


async def test_a_wrong_password_is_unavailable_and_never_shown(database: Database) -> None:
    password = "wrong-" + secrets.token_hex(8)
    config = DatabaseConfig(
        host=database.app.host,
        port=database.app.port,
        name=database.name,
        user=database.app.user,
        password=password,
    )
    engine = create_database_engine(config)
    try:
        with pytest.raises(StoreUnavailableError, match="can't be reached") as caught:
            async with PostgresStore(engine).transaction():
                pass
    finally:
        await engine.dispose()

    assert password not in "".join(traceback.format_exception(caught.value))
    assert password not in repr(config)
    assert password not in repr(engine)


async def test_a_server_that_is_not_there_is_unavailable() -> None:
    config = DatabaseConfig(host="127.0.0.1", port=free_port(), name="x", user="x", password="x")  # noqa: S106 — no server listens
    engine = create_database_engine(config)
    try:
        with pytest.raises(StoreUnavailableError, match="can't be reached"):
            async with PostgresStore(engine).transaction():
                pass
    finally:
        await engine.dispose()


# The startup check on the API's role


def _role_with(postgres: RunPostgres, database: Database, attribute: str) -> DatabaseConfig:
    name = f"probe_{uuid4().hex[:12]}"
    password = secrets.token_urlsafe(16)
    with postgres.server.admin() as connection:
        connection.execute(
            sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} " + attribute).format(
                sql.Identifier(name), sql.Literal(password)
            )
        )
        connection.execute(
            sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                sql.Identifier(database.name), sql.Identifier(name)
            )
        )
    with postgres.server.admin(database.name) as connection:
        connection.execute(
            sql.SQL("GRANT USAGE ON SCHEMA taban TO {}").format(sql.Identifier(name))
        )
    return DatabaseConfig(
        host=database.app.host,
        port=database.app.port,
        name=database.name,
        user=name,
        password=password,
    )


@pytest.mark.parametrize(
    ("attribute", "problem"),
    [
        ("SUPERUSER", "is a superuser"),
        ("CREATEROLE", "can create roles (CREATEROLE)"),
        ("CREATEDB", "can create databases (CREATEDB)"),
        ("BYPASSRLS", "bypasses row-level security (BYPASSRLS)"),
    ],
)
async def test_the_startup_check_refuses_a_privileged_role(
    postgres: RunPostgres, database: Database, attribute: str, problem: str
) -> None:
    engine = create_database_engine(_role_with(postgres, database, attribute))
    try:
        problems = await app_role_problems(engine)
    finally:
        await engine.dispose()

    assert any(found.endswith(problem) for found in problems)


async def test_the_startup_check_refuses_the_owner(owner_engine: AsyncEngine) -> None:
    problems = await app_role_problems(owner_engine)

    assert any("owns" in found and "in the taban schema" in found for found in problems)


@pytest.mark.parametrize(
    ("grant", "problem"),
    [
        ("UPDATE ON taban.site_versions", "has UPDATE on taban.site_versions"),
        ("DELETE ON taban.site_versions", "has DELETE on taban.site_versions"),
        ("TRUNCATE ON taban.site_versions", "has TRUNCATE on taban.site_versions"),
        ("UPDATE ON taban.activity", "has UPDATE on taban.activity"),
        ("DELETE ON taban.activity", "has DELETE on taban.activity"),
        ("TRUNCATE ON taban.activity", "has TRUNCATE on taban.activity"),
        ("UPDATE ON taban.publishes", "has UPDATE on taban.publishes"),
        ("UPDATE ON taban.publish_results", "has UPDATE on taban.publish_results"),
        ("DELETE ON taban.publish_settlements", "has DELETE on taban.publish_settlements"),
        ("TRUNCATE ON taban.hosting_sites", "has TRUNCATE on taban.hosting_sites"),
        ("UPDATE ON taban.previews", "has UPDATE on taban.previews"),
        ("UPDATE ON taban.preview_results", "has UPDATE on taban.preview_results"),
        ("DELETE ON taban.preview_settlements", "has DELETE on taban.preview_settlements"),
        ("DELETE ON taban.preview_removals", "has DELETE on taban.preview_removals"),
        (
            "TRUNCATE ON taban.preview_removal_results",
            "has TRUNCATE on taban.preview_removal_results",
        ),
        ("DELETE ON taban.clients", "has DELETE on taban.clients"),
        ("TRUNCATE ON taban.sites", "has TRUNCATE on taban.sites"),
        ("DELETE ON taban.team_members", "has DELETE on taban.team_members"),
        ("TRUNCATE ON taban.alembic_version", "has TRUNCATE on taban.alembic_version"),
    ],
)
async def test_the_startup_check_refuses_a_role_that_can_delete_or_change_history(
    owner_engine: AsyncEngine,
    app_engine: AsyncEngine,
    database: Database,
    grant: str,
    problem: str,
) -> None:
    async with owner_engine.begin() as connection:
        await connection.execute(text(f'GRANT {grant} TO "{database.app.user}"'))

    problems = await app_role_problems(app_engine)

    assert problems == [f"{database.app.user} {problem}"]


async def test_the_startup_check_refuses_a_member_of_the_owner_even_without_inherit(
    postgres: RunPostgres, database: Database
) -> None:
    config = _role_with(postgres, database, "")
    with postgres.server.admin() as connection:
        connection.execute(
            sql.SQL("GRANT {} TO {} WITH INHERIT FALSE").format(
                sql.Identifier(postgres.owner.name), sql.Identifier(config.user)
            )
        )
    engine = create_database_engine(config)
    try:
        async with engine.connect() as connection:
            # Without inheriting, the role can still become the owner.
            await connection.execute(text(f'SET ROLE "{postgres.owner.name}"'))
            await connection.execute(text("RESET ROLE"))
        problems = await app_role_problems(engine)
    finally:
        await engine.dispose()

    assert len(problems) == 1
    assert problems[0].startswith(f"{config.user} owns, or is a member of the role that owns,")
    assert problems[0].endswith("object(s) in the taban schema")
