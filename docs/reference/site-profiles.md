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
the reason. Neither holds any of the site's words. Writing them, and turning the
outline into a site file, is generation's job (task 3.1, #39).

Both are plain Python in `taban_domain`, with no I/O and no AI:
- `PROFILES` maps every `BusinessKind` to its `Profile`, in
  `taban_domain/profiles/catalogue.py`;
- `site_outline(facts)` takes the `IntakeFacts` from
  [`intake_facts`](intake.md#for-generation) and returns a `SiteOutline`.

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

`test_site_outline.py` checks the rules above against every kind and every
`serves` value, the shared 500 seeded intakes, and the fixture intakes.

A new `BusinessKind` is a change to the site file schema
(the `site-schema-change` skill). Its profile is then one more entry in
`PROFILES`, which the tests require.
