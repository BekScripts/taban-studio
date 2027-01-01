from collections.abc import Callable

import pytest

from taban_domain import (
    HOSTING_SITE_NAME_LIMIT,
    PublishFailedError,
    PublishNotAuthorisedError,
    PublishNotFoundError,
    PublishRateLimitedError,
    PublishTargetError,
    PublishUnexpectedError,
    SiteDeploy,
    hosting_site_name,
    hosting_slug,
)

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("slug", "suffix", "name"),
    [
        ("fictional-falls-plumbing", "k3x9", "fictional-falls-plumbing-k3x9"),
        ("a", "1", "a-1"),
        ("x" * 58, "abcd", "x" * 58 + "-abcd"),
    ],
)
def test_names_a_hosting_site_from_slug_and_suffix(slug: str, suffix: str, name: str) -> None:
    assert hosting_site_name(slug, suffix) == name


def test_the_longest_name_allowed_is_one_address_label() -> None:
    assert len(hosting_site_name("x" * 58, "abcd")) == HOSTING_SITE_NAME_LIMIT == 63


@pytest.mark.parametrize(
    ("slug", "suffix"),
    [
        ("", "k3x9"),
        ("plumbing", ""),
        ("Plumbing", "k3x9"),
        ("plumbing-", "k3x9"),
        ("-plumbing", "k3x9"),
        ("plumbing", "-k3x9"),
        ("plumbing--co", "k3x9"),
        ("plumbing_co", "k3x9"),
        ("plumbing.co", "k3x9"),
        ("plumbing", "k3x9/"),
        ("plombería", "k3x9"),
        ("x" * 59, "abcd"),
    ],
)
def test_refuses_a_name_that_is_not_one_plain_address_label(slug: str, suffix: str) -> None:
    with pytest.raises(ValueError, match="lowercase letters and digits joined by single hyphens"):
        hosting_site_name(slug, suffix)


@pytest.mark.parametrize(
    "error",
    [
        PublishNotAuthorisedError,
        PublishNotFoundError,
        PublishRateLimitedError,
        PublishFailedError,
        PublishUnexpectedError,
    ],
)
def test_every_publish_error_is_a_publish_target_error(error: type[Exception]) -> None:
    assert issubclass(error, PublishTargetError)


def test_a_rate_limit_keeps_the_wait_asked_for() -> None:
    error = PublishRateLimitedError("limited", retry_after=7.0)

    assert (str(error), error.retry_after) == ("limited", 7.0)


def test_a_rate_limit_may_not_say_how_long_to_wait() -> None:
    assert PublishRateLimitedError("limited").retry_after is None


@pytest.mark.parametrize(
    "error",
    [
        PublishTargetError("no"),
        PublishNotAuthorisedError("no"),
        PublishNotFoundError("no"),
        PublishRateLimitedError("no", retry_after=7.0),
        PublishFailedError("no"),
        PublishUnexpectedError("no"),
    ],
)
def test_an_error_claims_nothing_unless_the_target_says_so(error: PublishTargetError) -> None:
    assert (str(error), error.deploy_id, error.nothing_changed) == ("no", None, False)


def test_an_error_carries_what_the_target_knows() -> None:
    limited = PublishRateLimitedError("limited", deploy_id="deploy-1", nothing_changed=True)

    assert (limited.deploy_id, limited.nothing_changed) == ("deploy-1", True)


@pytest.mark.parametrize(
    "make",
    [
        lambda: PublishTargetError("no", "deploy-1"),  # type: ignore[misc]  # what must fail
        lambda: SiteDeploy("d", "s", "ready", False, None, True),  # type: ignore[misc]  # what must fail
    ],
)
def test_the_optional_facts_are_given_by_name_only(make: Callable[[], object]) -> None:
    with pytest.raises(TypeError, match="positional"):
        make()


def test_a_deploy_does_not_say_it_is_live_by_default() -> None:
    assert SiteDeploy("d", "s", state="ready", draft=False, address=None).live is None


@pytest.mark.parametrize(
    ("name", "limit", "slug"),
    [
        ("Fernbrook Gutters", 54, "fernbrook-gutters"),
        ("  Plombería Ñandú & Sons! ", 54, "plomberia-nandu-sons"),
        ("Fernbrook Gutters", 10, "fernbrook"),
        ("水道屋", 54, "site"),
        ("—", 54, "site"),
    ],
)
def test_a_client_name_becomes_a_plain_slug(name: str, limit: int, slug: str) -> None:
    assert hosting_slug(name, limit=limit) == slug
    assert hosting_site_name(slug, "k3x9")
