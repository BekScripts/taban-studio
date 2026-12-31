"""The rules on builds that need no I/O: addresses, results and the output hash."""

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError

from taban_domain import (
    Build,
    BuilderRun,
    BuildOutput,
    BuildReason,
    NewBuild,
    NewBuildResult,
    base_url_problem,
    output_hash,
    outputs_to_remove,
    site_version_build_started,
)

HASH = "0" * 64

# Shared with the builder's command-line test, so the two rules can't drift apart.
PUBLISH_ADDRESSES = json.loads(
    (Path(__file__).resolve().parents[3] / "fixtures" / "publish-addresses.json").read_text("utf-8")
)
NOT_AN_ORIGIN = (
    "A site is published at exactly an https:// address and its host, such as "
    "https://example.com: no path, query, fragment, user name or password."
)


def new_build(**overrides: object) -> NewBuild:
    values: dict[str, object] = {
        "site_id": uuid4(),
        "version_id": uuid4(),
        "mode": "publish",
        "base_url": "https://fictional-falls.example",
        "year": 2026,
        "requested_by": uuid4(),
    }
    return NewBuild.model_validate(values | overrides)


@pytest.mark.unit
@pytest.mark.parametrize(
    ("address", "accepted"),
    [
        *((row["address"], row["accepted"]) for row in PUBLISH_ADDRESSES["addresses"]),
        *((row["address"], row["api"]) for row in PUBLISH_ADDRESSES["known_differences"]),
    ],
)
def test_a_publish_address_gets_the_shared_tables_answer(address: str, accepted: bool) -> None:
    # The whole message is compared, so a refusal can't repeat the address.
    assert base_url_problem("publish", address) == (None if accepted else NOT_AN_ORIGIN)


@pytest.mark.unit
def test_a_publish_build_needs_an_address() -> None:
    assert base_url_problem("publish", None) == "A publish build needs the site's address."


@pytest.mark.unit
def test_a_publish_address_that_is_not_valid_text_is_refused() -> None:
    assert base_url_problem("publish", "https://fictional\ud800.example") == NOT_AN_ORIGIN


@pytest.mark.unit
@pytest.mark.parametrize(
    "base_url", [None, "http://localhost:8765", "https://fictional-falls.example"]
)
def test_a_preview_may_have_an_http_or_https_address_or_none(base_url: str | None) -> None:
    assert base_url_problem("preview", base_url) is None


@pytest.mark.unit
@pytest.mark.parametrize(
    "base_url",
    [
        "http://fictional-falls.example",
        "https://fictional-falls.example/",
        "https://fictional-falls.example/shop",
        "https://fictional-falls.example:8443/shop/",
        "https://fictional-falls.example:443",
        "https://fictional-falls.example.",
        "HTTPS://Fictional-Falls.example",
        "https://b\u00fccher.example",
        "https://127.1",
    ],
)
def test_a_preview_accepts_an_address_that_is_not_an_exact_origin(base_url: str) -> None:
    assert base_url_problem("preview", base_url) is None


@pytest.mark.unit
@pytest.mark.parametrize(
    ("base_url", "problem"),
    [
        ("https://fictional-falls.example:http", "The site's address is not a URL."),
        ("https://fictional-falls.example:65536", "The site's address is not a URL."),
        ("https://[2001:db8::1", "The site's address is not a URL."),
        (
            "ftp://fictional-falls.example",
            "The site's address must start with http:// or https://.",
        ),
        ("fictional-falls.example", "The site's address must start with http:// or https://."),
        ("", "The site's address must start with http:// or https://."),
        ("https://", "The site's address has no host."),
        ("https:///shop", "The site's address has no host."),
        (
            "http://owner:hunter2@fictional-falls.example",
            "The site's address may not hold a user name or password.",
        ),
        (
            "https://@fictional-falls.example",
            "The site's address may not hold a user name or password.",
        ),
        ("https://fictional-falls.example/?page=1", "The site's address may not have a query."),
        ("https://fictional-falls.example?", "The site's address may not have a query."),
        ("https://fictional-falls.example/#top", "The site's address may not have a fragment."),
        ("https://fictional-falls.example#", "The site's address may not have a fragment."),
        ("https://fictional falls.example", "The site's address may not hold spaces."),
        ("https://fictional-falls.example ", "The site's address may not hold spaces."),
    ],
)
def test_a_preview_refuses_an_address_with_the_rule_it_breaks(base_url: str, problem: str) -> None:
    assert base_url_problem("preview", base_url) == problem


@pytest.mark.unit
@pytest.mark.parametrize(
    ("base_url", "problem"),
    [
        ("ftp://owner@fictional falls.example:http/?a#b", "is not a URL"),
        ("ftp://owner@fictional falls.example/?a#b", "must start with http:// or https://"),
        ("https://owner@/?a#b c", "has no host"),
        ("https://owner@fictional falls.example/?a#b", "user name or password"),
        ("https://fictional falls.example/?a#b", "may not have a query"),
        ("https://fictional falls.example/#b", "may not have a fragment"),
    ],
)
def test_a_preview_names_the_first_rule_an_address_breaks(base_url: str, problem: str) -> None:
    found = base_url_problem("preview", base_url)

    assert found is not None
    assert problem in found


@pytest.mark.unit
def test_base_url_problem_never_quotes_the_address() -> None:
    found = base_url_problem("publish", "http://private-client-name.example")

    assert found is not None
    assert "private-client-name" not in found


@pytest.mark.unit
@pytest.mark.parametrize(
    "base_url", ["http://fictional-falls.example", "https://fictional-falls.example/shop"]
)
def test_new_build_refuses_a_publish_address_that_is_not_an_exact_origin(base_url: str) -> None:
    with pytest.raises(ValidationError, match=r"exactly an https:// address and its host"):
        new_build(base_url=base_url)


@pytest.mark.unit
def test_a_stored_publish_build_loads_with_an_address_a_new_one_may_not_have() -> None:
    values = new_build().model_dump() | {
        "id": uuid4(),
        "requested_at": datetime.now(UTC),
        "base_url": "https://fictional-falls.example/shop",
    }

    build = Build.model_validate(values)

    assert build.base_url == "https://fictional-falls.example/shop"


@pytest.mark.unit
def test_new_build_accepts_a_preview_with_no_address() -> None:
    build = new_build(mode="preview", base_url=None)

    assert build.base_url is None


@pytest.mark.unit
@pytest.mark.parametrize("year", [1999, 10_000])
def test_new_build_refuses_a_year_out_of_range(year: int) -> None:
    with pytest.raises(ValidationError, match="year"):
        new_build(year=year)


@pytest.mark.unit
@pytest.mark.parametrize(
    ("values", "message"),
    [
        ({"outcome": "failed"}, "failure exactly when the build failed"),
        ({"outcome": "refused", "failure": "timed_out"}, "failure exactly when the build failed"),
        ({"outcome": "succeeded"}, "output exactly when the build succeeded"),
        (
            {"outcome": "refused", "output": {"hash": HASH, "file_count": 1, "bytes": 1}},
            "output exactly when the build succeeded",
        ),
    ],
)
def test_build_result_refuses_an_inconsistent_outcome(
    values: dict[str, object], message: str
) -> None:
    with pytest.raises(ValidationError, match=message):
        NewBuildResult.model_validate({"build_id": uuid4()} | values)


@pytest.mark.unit
def test_build_result_accepts_each_consistent_outcome() -> None:
    output = BuildOutput(hash=HASH, file_count=3, bytes=1200)

    results = [
        NewBuildResult(build_id=uuid4(), outcome="succeeded", output=output),
        NewBuildResult(build_id=uuid4(), outcome="refused"),
        NewBuildResult(build_id=uuid4(), outcome="failed", failure="interrupted"),
    ]

    assert [result.outcome for result in results] == ["succeeded", "refused", "failed"]


@pytest.mark.unit
def test_build_result_refuses_a_log_over_the_limit() -> None:
    with pytest.raises(ValidationError, match="at most 65536 characters"):
        NewBuildResult(build_id=uuid4(), outcome="refused", log="x" * 65_537)


@pytest.mark.unit
@pytest.mark.parametrize("code", ["Placeholder", "media.", ".missing", "media missing", ""])
def test_build_reason_refuses_a_code_out_of_format(code: str) -> None:
    with pytest.raises(ValidationError, match="code"):
        BuildReason(code=code, message="A reason.")


@pytest.mark.unit
def test_build_output_refuses_a_hash_that_is_not_sha256_hex() -> None:
    with pytest.raises(ValidationError, match="hash"):
        BuildOutput(hash="A" * 64, file_count=1, bytes=1)


@pytest.mark.unit
def test_output_hash_is_the_sha256_of_the_sorted_manifest() -> None:
    a, b = hashlib.sha256(b"a").hexdigest(), hashlib.sha256(b"b").hexdigest()
    manifest = f"index.html\0{a}\nmedia/van.webp\0{b}\n".encode()

    found = output_hash([("media/van.webp", b), ("index.html", a)])

    assert found == hashlib.sha256(manifest).hexdigest()


@pytest.mark.unit
def test_output_hash_changes_when_a_file_moves_or_changes() -> None:
    a, b = hashlib.sha256(b"a").hexdigest(), hashlib.sha256(b"b").hexdigest()
    original = output_hash([("index.html", a)])

    assert output_hash([("about/index.html", a)]) != original
    assert output_hash([("index.html", b)]) != original
    assert output_hash([("index.html", a), ("robots.txt", b)]) != original


@pytest.mark.unit
def test_builder_run_keeps_everything_inside_its_work_folder() -> None:
    run = BuilderRun(work_dir=Path("/work/build"), mode="preview", base_url=None, year=2026)

    paths = [run.site_file, run.media_dir, run.out_dir, run.report_file]

    assert all(path.parent == Path("/work/build") for path in paths)
    assert len(set(paths)) == len(paths)


@pytest.mark.unit
def test_build_started_activity_names_the_build_and_its_version() -> None:
    client, site, version, build, actor = uuid4(), uuid4(), uuid4(), uuid4(), uuid4()

    entry = site_version_build_started(
        actor_id=actor, client_id=client, site_id=site, version_id=version, build_id=build
    )

    assert (entry.kind, entry.client_id, entry.site_id, entry.version_id, entry.build_id) == (
        "site_version.build_started",
        client,
        site,
        version,
        build,
    )


@pytest.mark.unit
def test_an_output_is_removed_only_when_not_latest_recent_or_published() -> None:
    latest, recent, published, old, orphan = (uuid4() for _ in range(5))

    removed = outputs_to_remove(
        frozenset({latest, recent, published, old, orphan}),
        latest=frozenset({latest}),
        recent=frozenset({recent}),
        published=frozenset({published}),
    )

    assert removed == {old, orphan}
