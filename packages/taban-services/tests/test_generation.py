"""The generator interface's own types, and the generator that uses no AI."""

import asyncio
import json
from typing import Any

import pytest
from intake_samples import mappable_intake

from taban_domain import Intake, MissingFactsError, intake_facts, parse_site_file, site_skeleton
from taban_services import GenerationFailedError, SkeletonGenerator, StepTime, Usage

pytestmark = pytest.mark.unit


def test_the_skeleton_generator_gives_the_skeleton_and_no_words() -> None:
    intake = mappable_intake(1)
    before = intake.model_dump_json()
    ticks = iter([10.0, 11.0, 13.5])

    result = asyncio.run(SkeletonGenerator(clock=lambda: next(ticks)).generate(intake))

    assert parse_site_file(result.site) == site_skeleton(intake_facts(intake))
    assert json.loads(json.dumps(result.site)) == result.site
    assert result.words == ()
    assert result.steps == (StepTime("facts", 1.0), StepTime("skeleton", 2.5))
    assert result.usage is None
    assert intake.model_dump_json() == before


def test_the_skeleton_generator_refuses_an_intake_that_can_not_make_a_site() -> None:
    with pytest.raises(MissingFactsError, match="can't make a site file yet"):
        asyncio.run(SkeletonGenerator().generate(Intake()))


@pytest.mark.parametrize("seconds", [-0.1, float("nan"), float("inf")])
def test_a_time_that_can_not_be_one_is_refused(seconds: float) -> None:
    with pytest.raises(ValueError, match="zero or more seconds"):
        StepTime("words", seconds)


@pytest.mark.parametrize("counts", [(-1, 0), (0, -1)])
def test_a_token_count_that_can_not_be_one_is_refused(counts: tuple[int, int]) -> None:
    with pytest.raises(ValueError, match="zero or more"):
        Usage("fictional-model", *counts)


def test_a_failure_with_a_reason_off_the_list_is_refused() -> None:
    reason: Any = "Call +1 555 555 0111"

    with pytest.raises(ValueError, match="Not a known reason") as caught:
        GenerationFailedError(reason)

    assert "555" not in str(caught.value)
