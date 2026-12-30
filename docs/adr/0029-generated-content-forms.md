# 0029. Content forms are generated from the site file's schema

- Status: Accepted
- Date: 2026-12-30
- Decided in the task 2.8 plan review (issue #37)

## Context

From task 2.8 the team edits a site's words, images and options in the team
app, often with the client beside them. The site file holds sixteen section
types, nested lists (price groups of price items, opening periods, team
members), placeholders that any of about sixty fields may hold, and
references from sections to its media. It will keep growing: a new section
type or field is added through the `site-schema-change` skill every few
tasks.

Hand-written forms, one per section type, would have to change with every
one of those additions, and a field missed would be a field the team can't
edit. The format already has one description both sides share: the JSON
Schema in `contracts/site-file.schema.json`, generated from the Pydantic
models (ADR 0007).

Three rules from elsewhere shape the editor:

- Structure belongs to other tasks: pages, the order and layout of sections,
  and the theme to the structure controls (#36); a media item's file, size and
  poster to uploads (#34).
- A placeholder is never filled, and never made, by the software (ADR 0007).
- A review is someone's own words, copied from a named source as published
  (D12, ADR 0007).

## Decision

**We will generate the content editor's forms from the site file's JSON
Schema.** The team app compiles the schema into a small set of field kinds,
one per schema shape (text, choice, media reference, object, list, union,
nullable, placeholder-or-value), and draws every part of the site through
them. A shape the compiler doesn't know is an error that fails a test, never a
field silently left out. A new field or section type made of known shapes
appears in the editor with no editor code.

Within that:

- **A site is edited one part at a time**: the business, one page with all
  its sections, or the photos and videos. Each part is one server action form
  (ADR 0026), and each save makes one version.
- **A field's name is its location in the site file**, written the way the
  API reports a problem's location (`pages[0].sections[2].heading`). An error
  from the API lands on its field by name, or on the nearest object the form
  shows.
- **Structure is declared, not drawn.** One list, with a reason for each
  entry, names the paths the editor never posts. The action reads a post on
  top of the version it was opened from, through names made from the
  compiled schema only, so a field the form doesn't hold keeps the version's
  value, and structure can't change through this form. An unchanged post
  saves an identical file.
- **A placeholder stays one until a person types a value**, and becomes one
  only when a person ticks "still to fill in" and says what is needed.
- **A saved review is read-only.** It can be removed or moved, and a new one
  needs the reviewer, the words and the source. A mistake is corrected by
  removing it and adding it again as published. A review posted back is
  ignored: the version's copy is kept.
- **A field can be offered only while another allows it.** A business that
  only travels to its customers shows no address (D25), so the editor doesn't
  offer one, and keeps a saved one as it is.

The schema says nothing about labels, which text is a paragraph, or which
property names a media item, so for now the editor reads them from the
schema's names: a property in words as its label, its `maxLength` for a line
or a box, and a slug under a key ending `_id` or `_ids` as a media reference.
A test holds the last of these to every fixture and sample.

## Alternatives considered

- **A form written by hand for each section type.** Every schema change would
  need an editor change too, and the editor would lag the format. The
  sixteen section types and their lists are already more than the intake
  form, which is the largest hand-written form, and it stays one fixed shape.
- **A JSON Schema form library** (react-jsonschema-form and the like). They
  render on the client with JavaScript, so a form wouldn't work with it off
  (ADR 0026); they have no notion of the site file's placeholders, structure
  or review rules; and they would add a large dependency to the team app for
  the part of the work that is simple.
- **Posting the whole site file from every form, structure included, in
  hidden fields.** Bigger posts, and a hand-made post could change the
  structure or a review. Reading on top of the version keeps what the form
  doesn't show out of the post entirely.
- **One form for the whole site.** A long site would be one very long form on
  a phone, and a refused save would send the team back through all of it.
- **One section at a time.** Many more versions, and more steps for the
  common edit of a page's words.
- **Labels, line counts and media kinds added to the schema first.** Better
  forms, but a change to the format's contract that other work depends on.
  It is left as a follow-up, once the editor shows which hints it needs
  most.

## Consequences

- A new field or section type made of known shapes needs no editor work. A
  new kind of shape fails `schema.test.ts` until it has a field kind.
- A new structure field must be added to the structure list in
  `src/lib/site-editor/parts.ts`, or the editor offers it. The form tests
  check that no structure path is offered and that every other value is.
- Labels read from property names are plainer than hand-written ones, and a
  description written for developers shows as a field's hint as it is.
- The team app's image is built from `web/` alone, so the running app can't
  read `contracts/`. `make contracts` also writes the schema into
  `@taban/site-types` as `siteFileSchema`, and `make check-contracts` keeps
  it fresh; the editor compiles it once when the server starts.
- Changing a union's variant (a video from a link to a file) and changing a
  media item's file aren't possible here: they belong to #34 and #36.
- The media picker lists the site's items by kind and alt text; #34 adds
  thumbnails and an upload to the same list.
