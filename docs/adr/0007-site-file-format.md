# 0007. The site file format, version 1

- Status: Accepted
- Date: 2026-12-04

## Context

Every client website is described by one structured **site file**. The
generator fills it, the team app edits it, the section library renders it and
the publisher ships it; no part of the system writes per-client website code.
Every later task reads or writes this file, so its shape is expensive to
change, and it has to be agreed on by Python (where it is defined, ADR 0005) and
TypeScript (where it is rendered, ADR 0003).

The format also has to carry the project's honesty rules: a fact missing from
the intake is flagged, never guessed; reviews are never invented; and a site
with anything still missing must not be publishable.

## Decision

We will define the site file as Pydantic models in `solise-domain`, export its
JSON Schema to `contracts/site-file.schema.json`, and generate the TypeScript
types in `@solise/site-types` from that schema. A freshness check in
`make check` and CI fails when the generated files are stale.

Within the format:

- **Sections are a discriminated union on `type`.** Ten types, each with its
  own fields. Each declares its allowed layouts as a `Literal` of two names, so
  an unknown layout is a validation error and the section library (task 1.3)
  builds exactly the layouts the schema names.
- **Missing facts are placeholders.** A field that states a fact the intake
  might not supply is typed `Fillable[T]`: either a real value or
  `{"placeholder": true, "note": "..."}`. `find_placeholders` lists every one
  with its location, so publishing can be blocked until they are filled. The
  business name, page slugs, ids, enums and media fields never accept one.
- **Reviews are real or absent.** A review records the reviewer as published,
  its source and an optional link. There is no placeholder or sample form: a
  site with no real reviews has no reviews section.
- **Media by reference.** Photos and videos live once in `media`, with an id,
  a storage key, dimensions and (for images) required alt text. Sections, SEO
  fields and video posters refer to them by id, and validation rejects a
  reference to a missing id or to the wrong kind of asset.
- **Rules that span fields live in Python.** Unique slugs and ids, the home
  page, media references and the booking URL are checked by a model validator,
  which reports every problem at once with a location and a fix. JSON Schema
  cannot express them; the TypeScript tests list them as Python-only.
- **Versioned from day one.** `schema_version` is the literal `1`.
  `parse_site_file` runs a migration step before validating: it rejects a
  missing, non-integer, too old or too new version by name, and chains
  version-to-version migration functions. There are none yet; adding version 2
  means adding one function. A change that would make a valid file invalid
  needs a new version; adding something optional does not.
- **Unknown fields are rejected** everywhere, so a typo is an error rather than
  data silently dropped.

## Alternatives considered

- **Define the format in TypeScript or in hand-written JSON Schema.** The
  generator and validation run in Python, and Pydantic gives typed models,
  validation and the schema from one definition. Hand-written schema would be a
  second source of truth to keep in step with the models.
- **One generic section model with optional fields for every type.** Simpler to
  write, but any section could carry any field, layouts could not be checked
  per type, and the TypeScript side would lose narrowing on `type`.
- **Leave missing facts empty, or let the generator fill in plausible text.**
  Empty strings are indistinguishable from "intentionally blank", and plausible
  guesses are exactly the invented facts the honesty rules forbid. An explicit
  placeholder object can be found, counted and blocked on.
- **Placeholder as a sentinel string** (for example `"[[TODO: years]]"`). It
  would pass every string check, could leak onto a published page, and could
  not carry a structured note. An object cannot be mistaken for content.
- **Embed media (URLs or data) in sections.** The same photo would be repeated,
  alt text and dimensions would drift between copies, and replacing a file would
  mean editing every section. References keep one record per asset.
- **Layouts as free strings, checked later by the renderer.** A typo would only
  surface at render time, and the AI could invent layouts that do not exist.
- **No version until a breaking change.** Files written before the first
  version number would need guessing to migrate. Versioning from the first file
  costs one field.
- **Validate freshness with `git diff` after regenerating.** It would also fail
  `make check` locally whenever freshly regenerated files are not committed yet.
  Regenerating into a temporary folder and comparing gives the same answer in CI
  without touching the working tree.

## Consequences

- Every component, in either language, reads one shape, and a change to it is
  made once, in Python, then regenerated. The `site-schema-change` skill is the
  procedure.
- The generated TypeScript types are only as precise as JSON Schema: the
  cross-field rules are enforced in Python alone, so the TypeScript side must
  not treat a schema-valid file as fully valid. Saving goes through the API,
  which uses `parse_site_file`.
- Tightening any constraint, or removing or renaming anything, now costs a
  version bump and a migration. That is deliberate friction.
- Placeholders add a second shape to many fields, so every renderer and editor
  has to handle `Placeholder` where a string is expected.
- Theme ids are any slug for now; task 1.2 restricts them to real themes.
