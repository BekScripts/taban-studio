---
type: reference
title: Site profiles and outlines
---

# Site profiles and outlines

A **profile** says what a site for one kind of business holds:
- its pages and sections;
- the themes, palettes and primary actions that suit the kind;
- the tone of its words;
- the intake facts that matter most.

An **outline** is one profile applied to one intake's facts: the pages and
sections that site will have, each with a layout, and everything left out with
the reason. Neither holds any of the site's words.

A **skeleton** is an outline turned into a complete, valid site file: the
intake's facts in place, and a placeholder for every piece of writing. Writing
the words is generation's job (task 3.1, #39).

**Design variations** are the same skeleton in up to three looks, each from the
profile's own lists.

All four are plain Python in `taban_domain`, with no I/O and no AI:
- `PROFILES` maps every `BusinessKind` to its `Profile`, in
  `taban_domain/profiles/catalogue.py`;
- `site_outline(facts)` takes the `IntakeFacts` from
  [`intake_facts`](intake.md#for-generation) and returns a `SiteOutline`;
- `site_skeleton(facts)` takes the same facts, runs `site_outline`, and returns
  a `SiteFile` that `parse_site_file` has accepted;
- `design_variations(facts)` takes the same facts and returns one to three such
  `SiteFile`s.

The kind comes only from the intake: the team chooses it, and nothing here
guesses it.

## The profile format

| Field | What it holds |
| --- | --- |
| `kind` | The `BusinessKind` it is for. |
| `pages` | `PageSlot`s, the home page (slug `""`) first. |
| `themes` | Theme ids from the catalogue, best first. |
| `palettes` | Palette ids from the catalogue, best first. Each is made for at least one of `themes`. |
| `actions` | Primary actions (`call`, `quote`, `booking`, `order`), in order of preference. Always includes `call`. |
| `tone` | Short notes for the later prompt, such as "Warm and short." Guidance, never site text. |
| `ask_for` | The intake fields that matter most for this kind, most important first, dotted as in `IntakeGap`: `contact.booking_url`, `services.*.price`. |

A `PageSlot` has:
- a `slug`;
- a `purpose`, a note for the team and the prompt, never site text;
- its `sections`, an ordered list of `SectionSlot`s.

A `SectionSlot` has:
- a section `type`;
- the `layouts` allowed for this kind, best first;
- optional extra `needs`, a `Needs(all_of=…, one_of=…)`.

No section type appears twice on one page.

## What each section needs

The honesty rules are a fixed table, `SECTION_NEEDS`, that every profile
obeys. A slot's own `needs` can only add to it.

| Section | Needs |
| --- | --- |
| `hero`, `about`, `cta_band` | nothing: always present |
| `highlights`, `faq` | `services`, and `service_areas` or `hours` |
| `services` | `services` |
| `service_area_hours` | `service_areas` or `hours` |
| `quote_form` | `lead_email` |
| `booking` | `booking_url` |
| `location` | `address` |
| `price_list` | `prices` |
| `reviews` | `reviews` |
| `team` | `team` |
| `gallery` | `photos` |
| `video` | `video` |
| `before_after` | `before_after` |

Every highlight, every FAQ answer, and the hero, about and call-to-action text
restate a fact from the intake. None of them is a licence, insurance, a
guarantee, years in business, a price the intake doesn't hold, or a result.

A fact is present only when `IntakeFacts` holds a real value. A placeholder or
a not-applicable fact never counts.

| Fact | Present when |
| --- | --- |
| `phone`, `lead_email` | the value is known |
| `address` | the business doesn't serve `on_site`, and its address is known |
| `service_areas` | at least one place is named |
| `hours` | the opening hours are known |
| `booking_url`, `order_url` | the link is known |
| `services` | at least one service is listed |
| `prices` | at least one service has a known price |
| `reviews`, `team`, `photos`, `video`, `before_after` | never yet: the intake holds none of them |

So today an outline never has a reviews, team, gallery, video or
before-and-after section. It gets one once the intake can hold the facts behind it.

A `quote_form` in an outline is correct. The pre-publish checks (#53) still
refuse to publish a quote form until form delivery exists (#50).

## How the outline chooses

- **Sections:** each slot is kept when the facts it needs are present, in the
  profile's order. Anything not kept goes in `left_out`, with the facts it
  missed and the reason in words for the team.
- **Layouts:** the slot's first layout. Without photos, the image-led layouts
  in `IMAGE_LED` are skipped: hero `cover` and `split`, about `split` and
  `overlap`. Every slot lists at least one other layout.
- **Pages:** a page other than home is left out when nothing but its `hero`
  or `cta_band` would remain. The home page is always there.
- **Primary action:** the first of the profile's `actions` whose fact
  (`ACTION_NEEDS`: call needs `phone`, quote `lead_email`, booking
  `booking_url`, order `order_url`) is present. For `quote` and `booking`,
  its section (`ACTION_SECTIONS`) must also be in the outline. When none
  qualifies, the action is `call` with `action_waits_for` set to `phone`: the
  phone stays a placeholder, which blocks publishing until someone supplies it.
- **Looks:** the profile's `themes` and `palettes`, unchanged.
- **Package:** ignored. The outline gives every page the facts support,
  whatever package was sold. Cutting a Launch Page down to one page is
  generation's job.

## The site skeleton

The same facts always give the same skeleton. It takes:

- **from the facts, unchanged:** the `business`, the service names, and the
  prices;
- **from the outline:** the pages, sections, layouts and primary action, and
  the first of its `themes` and of its `palettes`;
- **fixed:** `motion` is `subtle`, and `media` is empty.

The team can preview a skeleton. The [pre-publish checks](pre-publish-checks.md)
refuse to publish it, and list every placeholder in it.

### What each section holds

Each section gets its type, its layout and an id. Every optional field not named
here is left out.

| Section | Placeholders | Facts |
| --- | --- | --- |
| `hero`, `cta_band`, `quote_form`, `booking` | `heading` | |
| `service_area_hours` | `heading` | drawn from `business` when the page is rendered |
| `location` | | drawn from `business` when the page is rendered |
| `about` | `heading`, `body` | |
| `highlights` | the `label` of three items | |
| `services` | `heading` | one item per service: its `name` |
| `faq` | `heading`, and one item's `question` and `answer` | |
| `price_list` | the `name` of one group | one item per service with a price: its `name` and `price` |

- Each placeholder's note says what to write. The notes are the fixed table
  `NOTES` in `taban_domain/skeleton.py`.
- An unknown price keeps the facts' own placeholder. A service that has no
  published price is in no price list.
- A service's description is left out: it is the team's note, not site text.

### Navigation labels

| Page slug | `nav_label` |
| --- | --- |
| `""` | Home |
| `services` | Services |
| `contact`, `quote` | Contact |
| `prices` | Prices |
| `menu` | Menu |
| `visit` | Visit, or Contact when the business serves `on_site` |

### Search fields

`seo.title` and `seo.description` can't be placeholders, so fixed patterns build
them from facts, copied exactly. The first that fits the limit is used.

- **Home page, `seo.title`** (60 characters): `name | trade in place`, then
  `name | trade`, then `name`, then the name cut to 60 characters.
- **Home page, `seo.description`** (160 characters): `name, trade in place`, then
  `name, trade`, then `name`.
- **Other pages, `seo.title`** (60 characters): `label | name`, with the name cut
  to fit.
- **Other pages, `seo.description`** (160 characters):
  `label: name, trade in place`, then `label: name, trade`, then `label: name`.

How the facts are used:

- **The place** is the city of a known address. For a business that serves
  `on_site`, or whose address is a placeholder, it is the first service area
  that is known. With neither, the patterns with a place are skipped.
- **A long name** is cut at the last space that fits, with nothing added. A
  first word longer than the limit is cut inside, never between a letter and its
  accent.

### Section ids

An id is the section type with `-` for `_`, such as `cta-band`. The next section
of that type on the site is `cta-band-2`, then `cta-band-3`, in page order. An id
the page shell writes itself (`SHELL_IDS`: `main`) is never used.

### What it refuses

`SkeletonError` names the section type or the page slug, never intake text:

- a `reviews`, `team`, `before_after`, `gallery` or `video` section in the
  outline, because the intake holds no facts for one;
- a page whose slug has no navigation label.

## Variations

`design_variations(facts)`, in `taban_domain/variations.py`, returns a
`DesignVariations`: the `variations`, best first, and `short_of`.

- Variation 1 is the site skeleton, byte for byte.
- The others differ from it only in `theme.id`, `theme.palette` and the sections'
  `layout`. The facts, pages, sections, order, ids, placeholders and search fields
  are the same, so words written for one variation's [slots](#word-slots) fit them
  all.
- Every theme, palette and layout is one the profile lists. The same facts always
  give the same variations.
- Like the skeleton, a variation can be previewed and never published as it is.

### Themes and palettes

Each variation has a theme and a palette no other has, and the palette is made for
the theme. They are chosen together: as many variations as possible, up to three,
then the best-ranked themes, then the best-ranked palettes for them. The first is
always the profile's first theme with its first palette.

| Kind | 1 | 2 | 3 |
| --- | --- | --- | --- |
| `trade` | bold, signal | clean, harbour | warm, honey |
| `home_services` | clean, moss | warm, sage | soft, mint |
| `beauty` | soft, plum | editorial, noir | warm, clay |
| `wellness` | soft, sage | clean, mint | warm, clay |
| `food` | rich, terracotta | warm, honey | editorial, noir |
| `fitness` | bold, signal | clean, mint | |
| `health` | clean, clinic | soft, harbour | |
| `auto` | bold, signal | clean, harbour | |
| `retail` | editorial, terracotta | warm, sage | clean, noir |
| `education` | clean, harbour | soft, mint | warm, sage |
| `pet_care` | soft, candy | warm, honey | clean, mint |
| `other` | clean, harbour | warm, terracotta | soft, sage |

With fewer than three, `short_of` is the first of these that is true. Otherwise it
is `None`.

| `short_of` | The profile lists |
| --- | --- |
| `themes` | fewer than three themes: `fitness`, `health` and `auto` today |
| `palettes` | fewer than three palettes |
| `pairs` | enough of both, but no three pairs made for each other |

### Layouts

Variation 2 draws each section with the second layout its slot allows, and
variation 3 with the third. Image-led layouts are skipped while there are no
photos, as in the outline. A section with fewer layouts uses its last one again,
never its first.

Each variation's `repeated` lists the sections drawn as in an earlier one: the page,
the section's id, the layout, and the first variation that has it (`same_as`).

Without photos, every `hero` is `centered` and every `about` is `stacked`, in every
variation.

### Motion

`theme.motion` is `subtle` in every variation. No profile lists a motion, and
neither decision about scripts is about this setting: D26 (ADR 0015) allows the
cover hero's video script, and D27 (#33) two scripted effects.

### How different they are

The tests hold every kind to these rules:

- no two variations share a theme or a palette;
- variations 2 and 3 each change, from variation 1, every section that has another
  layout;
- that is at least half of the site's sections, and a third of the home page's;
- variations 2 and 3 differ from each other in at least one home page layout.

Variations 2 and 3 differ from each other mostly by theme and palette. Where
most sections have two layouts, as few as one section in eleven is laid out
differently between them.

For a business that serves `at_location`, `service_area_hours` has no areas to show,
so its `side_by_side` layout is drawn as `stacked`: in that section the variations
differ only by theme and palette.

### Pictures for review

`uv run scripts/preview_variations.py` builds the variations of two fictional
fixtures, `copperlark-plumbing` and `quillfeather-kitchen`, and takes a picture of
each home page at 375px and 1280px, into `.preview/variations/`. It needs Chrome,
and works on no other intake. The pictures show placeholders and no photos, so they
are for judging colour, type and layout.

## Word slots

A **slot** is one place in a skeleton the AI may write. `word_slots(site, facts)`
lists them, and `apply_words(site, facts, words)` puts an answer's words in them
or refuses the answer. Both are in `taban_domain/words.py`, and neither calls an
AI.

[Word requests and answers](word-request.md) says what a writer is sent for these
slots, and how its raw answer becomes `words`.

### What is a slot

A placeholder is a slot only when all three hold:

- it is inside a page's section;
- its section type and field are in the skeleton's `NOTES`;
- its note is exactly that entry's note.

A placeholder for a fact the intake doesn't know is never a slot: the phone, the
lead email, the hours, a booking or ordering link, or a price. Neither are
`business.tagline` and `business.about`, the navigation labels, the search
fields, or a placeholder whose note the team wrote.

Each `WordSlot` has its `path`, `section`, `field` and `note`, and two limits read
from the site file's schema:

| Fields | `max_length` | `lines` |
| --- | --- | --- |
| every `heading`, and a question | 120 | `one` |
| a highlight's `label`, and a price group's `name` | 60 | `one` |
| the about section's `body`, and an answer | 2000 | `paragraphs` |

### Applying words

`words` is a list of `SlotWords(path, text)`. The result is the new `SiteFile`,
or a `WordsRefused` that lists every problem.

- Text is written exactly as given: never trimmed, reworded or cut.
- An answer may leave slots out. They stay placeholders, so the site still can't
  be published, and a later answer can fill them.
- One problem refuses the whole answer, and nothing is applied.
- A slot that has been written is no longer a slot.
- Both functions raise `WordsError` when the site's business isn't exactly the
  facts' business, so words are applied before the team edits the business.

| Code | Refused |
| --- | --- |
| `slot.unknown` | a path that isn't exactly a slot's |
| `slot.twice` | a slot given more than once, even with the same text |
| `text.empty` | no text, or only spaces |
| `text.too_long` | more characters than `max_length` |
| `text.control` | a control or invisible character, or a line break where `lines` is `one` |
| `text.markup` | `<` or `>` |
| `text.url` | `://`, `www.`, or a dotted name such as `copperlark.example` |
| `text.email` | an email address |
| `text.phone` | seven or more digits with only spaces, dots, brackets, hyphens or slashes between them |
| `text.filler` | text the [filler check](pre-publish-checks.md) refuses |
| `text.claim` | the wording of a [claim](#claims) no intake fact can back |

No problem repeats the answer's text. An unknown path is repeated only when it is
written like a real one, in at most 120 characters. Otherwise the problem gives
the entry's position in the answer, such as `words[3]`.

### Claims

The intake has no field for any of these six kinds, so each is refused outright.
The patterns are data, `CLAIM_PATTERNS` in `taban_domain/claims.py`.

| `kind` | Refused, for example |
| --- | --- |
| `review` | "Read our reviews", "five-star", "4.9/5", "loved by locals", "happy customers", four or more quoted words |
| `statistic` | any percentage, "500+ jobs", "hundreds of customers", "nine out of ten", "a team of 12", "two vans" |
| `years` | "20 years of experience", "since 2009", "founded by", "in business", "third-generation" |
| `licence` | "licensed", "certified", "qualified", "insured", "bonded and insured", "background-checked", "veteran-owned" |
| `award` | "award-winning", "voted", "the #1 plumber", "best in Riverside", "Riverside's top barbers", "salon of the year" |
| `guarantee` | "guaranteed", "warranty", "money back", "we promise", "or it's free", "no fix, no fee" |

- A text with two kinds of claim gives two problems. `WordProblem.kind` names the
  kind, and is `None` for every other code.
- Case, accents, full-width characters, curly quotes, dashes, `*`, `_` and line
  breaks make no difference.
- A denied claim ("we can't guarantee a time") and a question about the business's
  standing ("Are you insured?") are refused too. A bare "Yes" in the answer could
  not be checked.
- A claim typed into the intake's own text is refused as well: a business named
  "Five Star Plumbing", or a trade of "licensed electrician". The skeleton copies
  the name, trade, service names and prices itself, and this check never reads them.
- Allowed: "free quote", "same-day", tone words such as "trusted" and "expert", and
  ownership words such as "family-run".

### How much the claim check catches

`text.claim` knows the usual wording of a claim, not the facts. Each batch of lines
was written before the check ran on it.

| Batch | Claims caught at first | After its misses were studied | Ordinary lines refused at first |
| --- | --- | --- | --- |
| 1 | 24 of 44 | 42 of 44 | 1 of 60 |
| 2 | 21 of 33 | 33 of 33 | 0 of 56 |
| 3, `held_out.json` | 43 of 48 | not studied | 0 of 60 |

Batch 3 was written without sight of the patterns, which have not been changed since.
`test_claims.py` fails if they catch fewer of its claims, or refuse any of its
ordinary lines.

### What the rules don't catch

- **Whether the words are true.** A claim in unusual wording passes, so a person
  still has to read the site.
- **Claims with none of the usual words.** Batch 3's five misses were praise with no
  verb ("kind words from our regulars"), family history ("passed down from father to
  son"), and three promises: free if late, "the next one is on us", and "backed for"
  a distance. "Jacksonville's go-to lawn crew" passes too, because "go-to" is not one
  of the ranking words.
- **A place name in lower case.** A ranking tied to a place is found by the name's
  capital letter, so "Riverside's best plumber" is refused, but "riverside's best
  plumber" passes. Wider coverage is task 3.2's (#40).
- **Invented facts that aren't one of the six kinds:** "Open 24/7" when the hours are
  unknown, "No call-out fee", or "family-run". Those are task 3.2's (#40).
- **Disguises:** another language, look-alike letters, spaced-out letters, or a claim
  split across two slots.
- **Contact details in disguise:** `1-800-FLOWERS`, "leads at copperlark dot
  example", or a number written in words.

They also refuse some harmless text, which has to be reworded:

- "2015-2024" reads as a phone number, "We fix it.Call us" as a web address, and an
  emoji made by joining others holds an invisible character;
- a true service name such as "Warranty repairs", a "licensed bar", "20% off", and a
  question about the customer's own warranty all read as claims.

### Open question: the tagline and the about text

The notes on `business.tagline` and `business.about` say that generation writes
them, but nothing lets it yet, and the intake has no field for either. Until that
is decided, the team writes both in the editor. Whether the AI may write them,
and which check would cover them, is open for #39 and #40.

## Changing a profile

A profile is one entry in `PROFILES`. The tests in
`packages/taban-domain/tests/test_profiles.py` check every entry against the
schema and the catalogues:
- every kind has a profile;
- every layout is one the section allows;
- every theme and palette exists, and each palette fits one of the themes;
- the home page comes first, and the slugs are valid and unique;
- every slot has a layout that needs no photo;
- `call` is an action, and `quote` or `booking` has its section in the profile;
- every `ask_for` path names an intake field.

`test_design_variations.py` holds each kind's looks, written out by hand, and the
rules under [How different they are](#how-different-they-are). A change to a
profile's themes, palettes or layouts usually needs the table there, and the one on
this page, brought up to date.

`test_site_outline.py` checks the rules above against every kind and every
`serves` value, the shared 500 seeded intakes, and the fixture intakes.

A new page slug also needs its entry in `NAV_LABELS`
(`taban_domain/skeleton.py`): `test_site_skeleton.py` fails until it has one.

A new `BusinessKind` is a change to the site file schema
(the `site-schema-change` skill). Its profile is then one more entry in
`PROFILES`, which the tests require.
