"""Generating a site: the interface every generator meets, and one that uses no AI.

A generator takes one intake and gives back a site file as raw JSON, with the
words it wrote for the skeleton's slots exactly as it wrote them.
`taban_services.evaluation` judges the result and never takes the generator's
word for it.

How long each step took and how much of a model it used travel beside the
result. They differ from run to run, so nothing that judges a site reads them.
"""

import math
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Final, Literal, Protocol, get_args

from pydantic import JsonValue

from taban_domain import AnswerCode, Intake, SlotWords, intake_facts, site_skeleton

Clock = Callable[[], float]
"""Seconds on a clock that only goes forward; only the difference means anything."""

GenerationFailure = Literal["answer.missing", "generation.unfinished", AnswerCode]
"""Why a generator gave no site.

- `answer.missing`: there are no words for this intake.
- `generation.unfinished`: it stopped before it had a site to give.
- an `AnswerCode`: the raw answer couldn't be read. It is the first problem's.
"""


@dataclass(frozen=True)
class StepTime:
    """How long one step took.

    Attributes:
        name: The step, such as `facts` or `words`.
        seconds: How long it took. Never negative.
    """

    name: str
    seconds: float

    def __post_init__(self) -> None:
        """Refuse a time that can't be one."""
        if not math.isfinite(self.seconds) or self.seconds < 0:
            raise ValueError("A step's time must be zero or more seconds.")


@dataclass(frozen=True)
class Usage:
    """How much of a model one generation used. No price: prices change.

    Attributes:
        model: The model's name.
        tokens_in: Tokens sent to it.
        tokens_out: Tokens it wrote.
    """

    model: str
    tokens_in: int
    tokens_out: int

    def __post_init__(self) -> None:
        """Refuse a count that can't be one."""
        if self.tokens_in < 0 or self.tokens_out < 0:
            raise ValueError("A token count must be zero or more.")


@dataclass(frozen=True)
class GeneratedSite:
    """What a generator made from one intake. Its `repr` shows no site text.

    Attributes:
        site: The site file as raw JSON. It may break any rule: checking it is
            the reader's job.
        words: The answer for the skeleton's slots, exactly as it was given,
            whether or not it could be used.
        steps: How long each step took, in order.
        usage: What it used of a model; `None` when it used none.
    """

    site: Mapping[str, JsonValue] = field(repr=False)
    words: tuple[SlotWords, ...] = ()
    steps: tuple[StepTime, ...] = ()
    usage: Usage | None = None


class GenerationFailedError(Exception):
    """A generator could not make a site for this intake, and says so.

    Any other exception is a bug in the generator, not an answer from it.

    Attributes:
        code: Why, from the fixed list.
    """

    def __init__(self, code: GenerationFailure) -> None:
        if code not in get_args(GenerationFailure):
            raise ValueError("Not a known reason for a failed generation.")
        self.code: Final[GenerationFailure] = code
        super().__init__(f"No site was generated: {code}.")


class SiteGenerator(Protocol):
    """Makes a site file from an intake."""

    @property
    def name(self) -> str:
        """What the scorecard calls it."""
        ...

    async def generate(self, intake: Intake) -> GeneratedSite:
        """Make a site file from an intake.

        Args:
            intake: The intake. It is this call's own copy.

        Returns:
            The site file, the words in it, and what they took.

        Raises:
            GenerationFailedError: It could not make one.
            MissingFactsError: The intake lacks a fact every site needs.
        """
        ...


class StepTimer:
    """Times a generator's steps, one after another."""

    def __init__(self, clock: Clock) -> None:
        self._clock = clock
        self._last = clock()
        self._steps: list[StepTime] = []

    def done(self, name: str) -> None:
        """Record a step that has just ended.

        Args:
            name: The step. It began when the one before it ended, or when the
                timer was made.
        """
        now = self._clock()
        self._steps.append(StepTime(name, now - self._last))
        self._last = now

    @property
    def steps(self) -> tuple[StepTime, ...]:
        """The steps recorded so far, in order."""
        return tuple(self._steps)


class SkeletonGenerator:
    """The site skeleton and nothing more: facts in place, every word a placeholder.

    Attributes:
        name: Always `skeleton`.
    """

    name = "skeleton"

    def __init__(self, *, clock: Clock = time.perf_counter) -> None:
        """Make the generator.

        Args:
            clock: Times the steps; replaced in tests.
        """
        self._clock = clock

    async def generate(self, intake: Intake) -> GeneratedSite:
        """Build the skeleton.

        Args:
            intake: The intake.

        Returns:
            The skeleton, with no words.

        Raises:
            MissingFactsError: The intake lacks a fact every site needs.
        """
        timer = StepTimer(self._clock)
        facts = intake_facts(intake)
        timer.done("facts")
        site = site_skeleton(facts)
        timer.done("skeleton")
        return GeneratedSite(site=site.model_dump(mode="json"), steps=timer.steps)
