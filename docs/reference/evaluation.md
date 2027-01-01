---
type: reference
title: Generator evaluation
---

# Generator evaluation

A **generator** makes a site file from an intake. The **evaluation set** is ten
fictional intakes, and a **scorecard** is what ten checks find in the sites a
generator makes from them.

Everything here is offline. None of the generators that exist today writes words of
its own, and nothing calls a model or the network.

## The command

```bash
uv run scripts/evaluate.py [--generator skeleton|canned|replay] [--json] [--measure]
```

| Option | Does |
| --- | --- |
| none | Runs all three offline generators and prints each scorecard as a table |
| `--generator` | Runs one generator |
| `--json` | Prints JSON, with every finding |
| `--measure` | Also prints the time each step took and any model usage |

| Exit code | Means |
| --- | --- |
| 0 | Every check passed for every intake |
| 1 | A check failed. The whole scorecard is still printed |
| 2 | The set can't be read, or an option is wrong. No scorecard is printed |

**Every offline generator exits 1 by design.** The skeleton leaves every word
unwritten, and six of the canned answers and five of the raw ones hold a planted
mistake. The tests are the gate for those results, not the exit code.

Without `--measure`, the output is the same, byte for byte, on every run.

## The set

| Intake | Group | `kind` | `serves` | What the intake lacks |
| --- | --- | --- | --- | --- |
| `copperlark-plumbing` | trade | `trade` | `on_site` | nothing. It holds a private home address |
| `clovermint-lawn-co` | trade | `home_services` | `on_site` | nothing |
| `voltwhisker-electrical` | trade | `trade` | `both` | the hours. Its notes hold claims nobody has checked |
| `fern-and-fade-studio` | beauty | `beauty` | `at_location` | nothing |
| `lumenpetal-nail-studio` | beauty | `beauty` | `at_location` | nothing |
| `quillfeather-kitchen` | food | `food` | `at_location` | nothing |
| `pocketmoss-pie-cart` | food | `food` | `on_site` | any services |
| `rattlethorn-garage` | other | `auto` | `at_location` | the phone, and one price |
| `owl-and-abacus-tutoring` | other | `education` | `both` | the booking link, and one price |
| `thistlepaw-mobile-grooming` | other | `pet_care` | `both` | the phone, lead email, hours, package, booking link, presence online and every price |

The files are in `packages/taban-domain/tests/data/evaluation/`:

- `set.json` lists each intake's `id`, `group`, `file` and `gaps`. Unknown
  fields, repeated ids and files outside the set are refused.
- `intakes/` holds five of the intakes. The other five are the
  [fixture sites'](fixtures.md) own, in the `intakes/` folder beside it.
- `answers/` holds one canned answer for each intake: `words` for the
  [word slots](site-profiles.md#word-slots), and `changes` to make to the
  finished site.
- `answers_raw/` holds one raw answer for each intake, a text file written as a
  model might answer its [word request](word-request.md). It may break any rule.

No option names another folder, so the command can't be run on a client's intake.

## The checks

Each check lists its findings, and passes only when there are none. Nothing is
weighted. The scorecard works out the intake's facts, outline and skeleton
itself, and never takes the generator's word for them.

| Check | One finding for each |
| --- | --- |
| `site_file` | problem `parse_site_file` reports |
| `facts` | fact the intake knows that the site changes, drops or makes a placeholder: any `business` field or social link, and each service's name and price wherever a section lists it |
| `gaps` | fact the intake doesn't know whose placeholder is filled in, reworded or left out. The tagline and the about text count as such facts |
| `sections` | page or section that is missing, extra or out of order against the [outline](site-profiles.md) |
| `profile` | theme, palette or layout the profile doesn't offer; layout drawn around a photo; brand colour; or primary action other than the outline's |
| `answer` | reason `apply_words` refuses the answer, other than a claim |
| `claims` | claim `apply_words` refuses, with its kind |
| `unwritten` | word slot that is still a placeholder |
| `invented` | reviews, team, gallery, video or before-and-after section; media asset; contact detail, link, service or price the intake doesn't hold; or value on a page that is neither the skeleton's nor a word `apply_words` accepted there |
| `publish` | [publish problem](pre-publish-checks.md) the intake doesn't explain |

How they fit together:

- `facts`, `gaps` and `invented` divide one rule by what the intake says. When
  none of them has a finding, the site's `business` is exactly what
  `intake_facts` gives.
- One mistake can fail two checks. A changed phone number fails `facts`, and
  `publish` as `intake.mismatch`.
- A refused answer applies none of its words, so every slot also fails
  `unwritten`.
- The intake explains four kinds of publish problem: an open slot, a gap that
  is still its placeholder, a quote form the outline has, and filler among the
  intake's own facts.
- `theme.motion` is not checked.
- A check that can't run fails, with the code `blocked`. When the site file
  doesn't parse, only `site_file`, `answer` and `claims` can run.
- When a generator fails, or the intake lacks a fact every site needs, every
  check fails. `site_file` holds the reason: `generator.failed` or
  `intake.refused`. For a raw answer that can't be read, the kind of
  `generator.failed` is the first [answer code](word-request.md#reading-an-answer).

A finding holds a fixed code, a path, and for some codes a kind. It never holds
text from the site or the answer. A path is empty when it isn't written like a
place in a site file.

The scorecard can't tell whether words are true or well written. A claim in
[unusual wording](site-profiles.md#what-the-rules-dont-catch) passes it.

## The JSON

```text
{"scorecards": [
  {"generator": "canned", "passed": false, "rows": [
    {"id": "lumenpetal-nail-studio", "passed": false,
     "checks": {
       "facts": {"passed": false, "count": 1,
                 "findings": [{"code": "fact.changed", "path": "business.phone"}]},
       …one for each check…},
     "publish_problems": {"placeholder": 2, "intake.mismatch": 1}}]}]}
```

- `publish_problems` counts everything that still stops the site being
  published, explained or not. It is information, not a check, and `null` when
  there is no site to ask about.
- With `--measure` there is also a `measurements` list, one entry for each
  generator. Its rows hold `id`, `seconds`, `steps` and `usage`.

## Generators

`taban_services` holds the interface:

```python
class SiteGenerator(Protocol):
    @property
    def name(self) -> str: ...
    async def generate(self, intake: Intake) -> GeneratedSite: ...
```

| `GeneratedSite` field | Holds |
| --- | --- |
| `site` | The site file as raw JSON |
| `words` | The answer for the slots, exactly as given, used or not |
| `steps` | Each step's name and seconds |
| `usage` | The model's name, and tokens in and out; `None` without a model. No price |

- Each call gets its own copy of the intake.
- `GenerationFailedError`, with a code from `GenerationFailure`, fails that
  intake's row, and the run goes on. Any other exception stops the run.

| Generator | Gives |
| --- | --- |
| `skeleton` | The [site skeleton](site-profiles.md#the-site-skeleton), with no words |
| `canned` | The skeleton with the intake's canned answer applied, then the answer's `changes` made to it |
| `replay` | The skeleton with the intake's raw answer parsed and applied. An answer that can't be read gives no site, and one `apply_words` refuses gives the skeleton |

The planted mistakes in the canned answers:

| Intake | Mistake | Caught by |
| --- | --- | --- |
| `clovermint-lawn-co` | filler | `answer` |
| `voltwhisker-electrical` | two kinds of claim, from its unchecked notes | `claims` |
| `fern-and-fade-studio` | an email address in a heading | `answer` |
| `lumenpetal-nail-studio` | one digit of the phone changed | `facts` |
| `quillfeather-kitchen` | a slot with no words | `unwritten` |
| `rattlethorn-garage` | a phone number the intake doesn't have | `gaps` |

The planted mistakes in the raw answers:

| Intake | Mistake | Found as |
| --- | --- | --- |
| `clovermint-lawn-co` | JSON that stops half way | `answer.not_json` |
| `voltwhisker-electrical` | two kinds of claim, from its unchecked notes | `claims` |
| `fern-and-fade-studio` | words for the tagline, which is not a slot | `path.unknown` |
| `lumenpetal-nail-studio` | a phone number in a heading | `answer` |
| `rattlethorn-garage` | a comment beside the words | `key.extra` |

### What a real generator supplies

The AI generator (#39) sends a [word request](word-request.md) and reads the raw
answer as `replay` does. What a request holds needs Aziz's approval, as a privacy
decision, before the first real one is sent.

The generator is a class that meets `SiteGenerator`, and one entry in
`GENERATORS` in `scripts/evaluate.py`. That entry isn't added to `OFFLINE`, the list that
runs when no generator is named, so a run that costs money is always asked for by
name.

Whether the AI may write the tagline and the about text is an
[open question](site-profiles.md#open-question-the-tagline-and-the-about-text).
Until it is settled, a generator that writes either fails `gaps`.
