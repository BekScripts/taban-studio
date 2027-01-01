"""Replaying raw answers: the whole path a model's answer will take, with no model.

`ReplayGenerator` builds the word request, takes a raw answer written in
advance as if it had just come back, then parses and applies it. Only the
transport is missing.
"""

import time
from collections.abc import Mapping

from taban_domain import (
    AnswerRefused,
    Intake,
    KnownBusinessName,
    WordsRefused,
    apply_words,
    intake_facts,
    parse_word_answer,
    site_skeleton,
    word_request,
)
from taban_services.generation import Clock, GeneratedSite, GenerationFailedError, StepTimer


class ReplayGenerator:
    """A generator whose raw answers are written in advance: no model, no network.

    Attributes:
        name: Always `replay`.
    """

    name = "replay"

    def __init__(self, answers: Mapping[str, str], *, clock: Clock = time.perf_counter) -> None:
        """Make the generator.

        Args:
            answers: The raw answers, by the business's name exactly as its
                intake has it.
            clock: Times the steps; replaced in tests.
        """
        self._answers = dict(answers)
        self._clock = clock

    async def generate(self, intake: Intake) -> GeneratedSite:
        """Read this intake's raw answer and fill the skeleton with it.

        Words `apply_words` refuses are not used, so the site is then the
        skeleton, and the words are given back for the scorecard to judge.

        Args:
            intake: The intake.

        Returns:
            The site, with the answer's words exactly as they are written.

        Raises:
            GenerationFailedError: There is no answer for this business, or it
                can't be read. The code is then the first problem's.
            MissingFactsError: The intake lacks a fact every site needs.
        """
        timer = StepTimer(self._clock)
        name = intake.business.name
        raw = self._answers.get(name.value) if isinstance(name, KnownBusinessName) else None
        if raw is None:
            raise GenerationFailedError("answer.missing")
        facts = intake_facts(intake)
        timer.done("facts")
        skeleton = site_skeleton(facts)
        timer.done("skeleton")
        request = word_request(skeleton, intake)
        timer.done("request")
        words = parse_word_answer(raw, request)
        if isinstance(words, AnswerRefused):
            raise GenerationFailedError(words.problems[0].code)
        timer.done("answer")
        applied = apply_words(skeleton, facts, words)
        written = skeleton if isinstance(applied, WordsRefused) else applied
        timer.done("words")
        return GeneratedSite(site=written.model_dump(mode="json"), words=words, steps=timer.steps)
