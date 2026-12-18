---
name: site-schema-change
description: Add or change a field, a section type or a layout in the site file, and regenerate the contracts. Covers where the models live, placeholders, cross-field rules, when a change needs a new schema_version and a migration, make contracts, updating the shared samples on both sides, and the reference page. Use whenever the task touches the site file format, contracts/, web/packages/site-types, or solise_domain's site file models.
---

# Changing the site file

The site file is the contract the generator, the team app, the section library
and the publisher all read and write (ADR 0007). It is defined once, as
Pydantic models in `packages/solise-domain/src/solise_domain/site_file/`.
Everything else is generated from them or tested against them:

| File | Made by |
| --- | --- |
| `contracts/site-file.schema.json` | `make contracts`, from the models |
| `docs/reference/site-file.md` | `make contracts`, from the models |
| `web/packages/site-types/src/generated/` | `make contracts`, from the schema |
| `contracts/examples/` | **you, by hand** |

**Never edit a generated file.** Change the model, run `make contracts`, commit
both. `make check` fails if a generated file is stale and names it, so the push
hook refuses the push and `make signoff` posts nothing. The manual CI workflow's
`contracts` job runs the same check.

## Add or change a field

1. Edit the model. Every field gets `Field(description=...)`: the description
   becomes the TypeScript doc comment and the reference page entry.
2. Pick the type from `_types.py` (constrained strings) rather than a bare
   `str`. A new pattern needs an entry in `PATTERN_HINTS`, and must mean the
   same in Python and in ECMAScript regex, because ajv checks it too. Write
   it without lookarounds: spell out what is allowed instead, as
   `STORAGE_KEY_PATTERN` does to forbid `.` and `..` segments.
   Whole numbers are `StrictInt`, never `int`: a plain `int` silently accepts
   `true`, `4.0` and `"4"`. (ajv cannot see the `4.0` case, because
   `JSON.parse` turns it into `4`; Python still rejects it.)
3. **Placeholder or not?** Type it `Fillable[T]` if it states a fact about the
   business that the intake might not supply. Never for: the business name,
   page slugs, ids, enums, layouts, media fields, or anything in a review.
   Reviews are real or absent.
4. Optional fields are `T | None = Field(default=None, ...)`.
5. If the field refers to a media asset, yield it from the section's
   `media_references()` so the cross-reference check covers it.
6. A rule that spans fields goes in `SiteFile._check_site_rules` (in `site.py`)
   as a `SiteFileIssue` with a location and a message that says what to do.
   JSON Schema cannot express it, so it is Python-only: list it in the comment
   in `web/packages/site-types/src/index.test.ts` and in `DOCS_HEADER` in
   `scripts/export_contracts.py`.

## Theme ids and colours

`theme.id` is `ThemeId` from the theme catalogue, so its allowed values come
from `THEMES`, not from the site file models. Adding, renaming or removing a
theme, and the override contrast rule, follow the `site-theme` skill.

## Add a section type

1. A class in `sections.py` extending `_Section`, with
   `type: Literal["<name>"]` and `layout: Literal["<a>", "<b>"]`: at least
   two descriptive layout names. The section library builds exactly the
   layouts declared here (the `site-section` skill), and its catalog needs a
   fixture that uses the new type.
2. Add it to `SECTION_TYPES` and to the `Section` union, and export it from
   `solise_domain/__init__.py` and `web/packages/site-types/src/index.ts`.
3. Add it to `valid/full.json`, which uses every section type.

## Icons

A service item and a highlight item take an optional `icon`, an `IconName`
from `site_file/icons.py`. To offer another icon, add its name there (a
Lucide icon name, a plain word), run `make contracts`, then regenerate the
section library's icon module (the `site-section` skill, "Icons from the
site file"). Adding a name needs no new version; removing or renaming one
does.

## Add or rename a layout

Change the section's `layout` literal. Removing or renaming a layout breaks
existing files, so it needs a new version (below). Adding one does not.

## Does it need a new schema_version?

Version 2 (task 1.8a, ADR 0014) is the worked example: `kind` and `serves`
were required with no safe default, and the service area rule tightened, so
the format changed version and a migration derives the new fields from what
each old file already shows. Ask the ADR's three questions for every
change.

Task 1.9 is the worked example of a change that keeps the version: a new
section (`video`), a new optional field (`captions` on a video), and
`theme.motion`, which is optional and means `none` when absent. Had an
absent `motion` meant `subtle`, every existing file would have started
moving when rebuilt: a change of meaning, and a new version. Task 1.10 kept it too: an optional `booking_url` on a team member, and a
video link pattern that accepts more forms, which loosens a constraint.
Task 1.11a kept it again: `theme.palette` is optional (absent: the theme's
own colours), `editorial` is a new value of `ThemeId` (loosening), and
`before_after` is a new section. A rule that a palette must be made for the
theme applies only to the new field, so no existing file breaks.

Ask: **would a file that is valid today become invalid, or change meaning?**

| Change | New version and migration? |
| --- | --- |
| New optional field, new section type, new layout | No |
| New required field with no sensible default | Yes |
| Rename or remove a field, layout or section type | Yes |
| Tighten a constraint (shorter max length, narrower pattern) | Yes |
| Loosen a constraint | No |

A new version means, in `migrations.py` and `site.py`:

1. `CURRENT_SCHEMA_VERSION = 2`, and `schema_version: Literal[2]` on `SiteFile`.
2. A function in `MIGRATIONS` keyed `1` that takes a version 1 file (a dict),
   returns a new dict at version 2 with `schema_version` set to 2, and never
   mutates its input.
3. Tests: every old sample and fixture migrates and validates; a current
   file passes through unchanged; the migration's output is what you expect;
   and a file the migration gives a placeholder builds in preview and is
   refused in publish. Keep copies of the old samples and fixtures under
   `packages/solise-domain/tests/data/v<N>/` so the migration stays tested.
   A migration may copy or derive what a file already says, or add a flagged
   placeholder. It never invents a fact.
4. Update every sample in `contracts/examples/` to the new version.
5. An ADR if the reason is not obvious from the change.

## Update the samples

- `valid/full.json` uses every section type and every optional field.
- Each new rule gets `invalid/<rule>.json`: `minimal.json` with that one rule
  broken, and nothing else. Then:
  - add it to `EXPECTED_ERRORS` in `packages/solise-domain/tests/test_samples.py`
    (the location and a phrase from the message);
  - add it to `SCHEMA_RULES` or `PYTHON_ONLY` in
    `web/packages/site-types/src/index.test.ts`.
  Both tests fail if a sample is unlisted.
- A new placeholder in `full.json` goes in the expected list in
  `test_finds_exactly_the_placeholders_in_the_full_sample`.
- Fictional businesses only: `.example` domains, 555-01xx numbers.

## Regenerate and check

```bash
make contracts      # schema, reference page, TypeScript types
make check          # includes check-contracts
make docs-build
```

## Checklist

- [ ] Model changed; every new field has a `description`
- [ ] Placeholder decision made on purpose (`Fillable[T]` or not)
- [ ] Cross-field rule, if any, in `_check_site_rules` with an actionable message
- [ ] New version and migration if an existing file would break
- [ ] Samples updated; new rule has an invalid sample listed on both sides
- [ ] `make contracts` run and its output committed
- [ ] `make check` and `make docs-build` pass
