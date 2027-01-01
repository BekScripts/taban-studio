---
type: reference
title: Word requests and answers
---

# Word requests and answers

A **word request** is everything a writer is given to write a site's words: the
instructions, the [slots](site-profiles.md#word-slots), a few facts and the
answer's JSON Schema. A **raw answer** is what comes back, before anything has
checked it.

Both are plain data and name no AI provider. Nothing here calls a model or the
network. The code is in `taban_domain`: `word_request(site, intake)` and
`parse_word_answer(raw, request)`.

!!! warning "Before any real provider"

    A request holds facts about a real business. Aziz must approve what it holds,
    as a privacy decision of its own, before the first one is sent to any provider
    (#39). The approval of #125 covers offline work on fictional businesses only.

## What a request holds

`WordRequest.as_json()` is exactly what is sent:

| Key | Holds |
| --- | --- |
| `instructions` | `WORD_INSTRUCTIONS`, identical in every request. No fact is ever put into them |
| `tone` | the profile's tone notes |
| `primary_action` | `call`, `quote`, `booking` or `order` |
| `facts` | the facts below, as JSON |
| `slots` | each slot's `path`, `page`, `section`, `field`, `note`, `max_length` and `lines`, in file order |
| `answer_schema` | the answer's JSON Schema |

- `page` is the page's slug, `home` for the first page, or `other` for a slug no
  profile has.
- The same site and intake always give the same request, byte for byte.
- `WordRequest.withheld` lists the facts that were held back. It is for the team,
  and is not in `as_json()`.

## The facts

| Sent | Not sent |
| --- | --- |
| name, trade, kind, `serves` | phone, lead email, booking and ordering links |
| service areas | the whole address, the city included |
| each service's name | each service's description and price |
| opening periods: day, opens, closes | the note on the hours |
| | website, social and other links, package, the intake's notes |

- A fact the intake doesn't know is absent. The request never says it is missing.
- The descriptions, the hours note and the notes are free text nobody has checked.
- A price is left out because nothing checks a price written in the words. The site
  shows the real ones itself.
- The hours are sent because a business customers visit may list no service areas.
  Its highlights and questions then have no other "where or when".
- A test lists every field of the intake as sent or not sent, so a new field fails
  until someone decides.

### Facts held back

The name, the trade, the service areas and the services' names are typed by the
team, so each is checked before it is sent. One that breaks a rule is left out, and
`withheld` gives its field and the code, never its text. The site still shows it.

| Code | Held back |
| --- | --- |
| `fact.text` | text a slot would refuse: a [claim](site-profiles.md#claims), phone, email, web address, filler, markup or control character |
| `fact.own_address` | text that holds the intake's own street line or postal code, even when the site doesn't show the address |
| `fact.address_like` | a number with a street word after it, a number with "suite", "unit" or "PO box", or a five-digit number |
| `fact.instruction_like` | a line break, one of ``{ } [ ] < > ` ``, or one of the words "ignore", "instruction", "instructions", "system", "prompt", "assistant", "previous" and "disregard" |

- The last three compare whole words. Case, accents, full-width characters,
  spacing and punctuation make no difference.
- The word lists are data, in `taban_domain/word_instructions.py`.
- The rules are blunt on purpose, so a harmless "Heating system repair" or "5th
  Avenue Nails" is held back too. The cost is plainer words.
- They hold back nothing in the ten evaluation intakes.

### What the rules don't catch

**An address written in words the rules don't know is still sent.** Examples are a
street with no number that isn't the business's own, a number spelled out, part of
the business's own street line, a street word that isn't in the list, and a home
that is known by a name. So is an instruction in other words, in another language or in look-alike letters.

This is why a request needs the approval above before a real one is sent.

## The answer

```text
{"words": [{"path": "pages[0].sections[0].heading", "text": "…"}]}
```

`answer_schema` allows these keys and no others, only the request's paths, each
with its own slot's length limit, and no more entries than there are slots. A slot
may be left out.

### Reading an answer

`parse_word_answer` gives the words, exactly as written, or an `AnswerRefused`. It
stops at the first of these three, in this order:

| Code | Refused |
| --- | --- |
| `answer.too_large` | more than 128 KiB of UTF-8. The longest right answer to any of the 500 seeded intakes is under 70 KiB |
| `answer.not_json` | anything that isn't JSON alone: a cut-off answer, a code fence, text around it, `NaN`, or more than 8 levels of nesting |
| `key.repeated` | an object that gives a key twice |

Then it lists every problem in the answer's shape:

| Code | Refused |
| --- | --- |
| `type.wrong` | a value of the wrong type |
| `key.missing` | a missing `words`, `path` or `text` |
| `key.extra` | any other key |
| `path.unknown` | a path that isn't one of the request's, `business.tagline` and `business.about` included |

- A problem holds a code, a fixed message and a place: `answer`, `words` or an
  entry's position, such as `words[3]`. It never holds a key, a path or any text
  from the answer.
- Python's JSON error keeps the whole answer, so it is dropped where it is raised.
  No exception holds it or is chained to it.
- [`apply_words`](site-profiles.md#applying-words) does the rest: a slot written
  twice, a text that is too long, contact details, filler and claims.

## Replaying an answer

The `replay` generator takes a raw answer from a file and runs it the whole way:
request, parser, `apply_words` and the scorecard. See
[Generator evaluation](evaluation.md#generators).
