# 0025. The intake: a versioned document of facts, each known, not known or not applicable

- Status: Accepted
- Date: 2026-12-30

## Context

When Taban Digital lands a client, the team writes down what the business
does, where, when, how customers reach it, and which package was sold. Task
3.1 turns that intake into a site file, so the intake is generation's only
source of facts. The honesty rules turn a missing fact into a placeholder,
never a guess, so the intake must say plainly which facts are missing.

The constraints:

- "Not asked yet" and "the business has none" must be different. An empty
  website field must not tell generation that there is no website.
- Every save is kept, names the version it was based on, and is refused on a
  stale base, as site versions are (ADR 0022).
- A half-finished intake is normal: the team fills it in over a conversation
  or two.
- 3.1 should map the intake to the site file without translating types.

## Decision

**One document per save.** Each save is an immutable row in an append-only
table, `intake_versions`, holding the whole intake as JSONB with a
`format_version`. The client points at its current version
(`clients.current_intake_version_id`, a composite key that keeps it the
client's own), and an `intake.saved` activity entry names the version. A save
names its base and is refused with 409 `intake.conflict` on a stale one, in
one transaction with its activity entry, as site saves are.

**Every fact carries its state.** A fact is a tagged value:
`{"state": "known", "value": …}`, `{"state": "unknown"}`, or, only for facts a
business can lack (an address, a booking link, a website, a price),
`{"state": "not_applicable"}`. A fact left out is unknown, so a draft can be
sparse; a stored intake has every state written out. Lists are plain lists:
empty means nothing recorded, never "none".

**Site file types wherever the meaning is the same.** Name, trade, kind,
`serves`, address, service areas, phone, lead email, booking and ordering
links, opening periods and prices use the site file's own types, so a known
value is copied across unchanged and an unknown one becomes a placeholder.
`business.trade` is in the intake because the site file needs it and can't
hold a placeholder there. `presence.website` and `other_links` also accept
`http://`, in a type of their own: they are read, never published.

**Complete is worked out, never stored.** `intake_gaps` says, on every read,
which facts are missing before the intake is complete and which are still to
ask. A save is refused only for a malformed value. Rules that change with the
product live in `taban-domain`, as ADR 0022 says, and a change to them applies
to every stored intake at once.

**The API carries the domain's `Intake` as it is.** The intake's format
belongs to `taban-domain`, as the site file's does, versioned by
`format_version`. A change to it changes `contracts/openapi.json`, which
`make check` holds, so it can't change the API without anyone noticing. Each
kind of known value is a named model (`KnownPhone`, `KnownEmail`, …) so the
spec and the generated TypeScript types have stable names.

## Alternatives considered

- **Tables per part (services, hours, links), with versions.** Every save
  would copy rows into four or five tables, and a new field would need a
  migration. Nothing queries one fact across intakes; generation reads an
  intake whole.
- **Columns on `clients`.** No history, and two people would overwrite each
  other.
- **Empty means unknown, and a separate "has none" flag per field.** Two
  things to keep in step per field, and every reader must check both. A
  tagged value can't be half of each.
- **A "complete" flag stored with each version.** It would go stale the
  moment the rules change.
- **One `site_versions` table for both documents.** They are different
  documents with different owners: an intake belongs to a client and feeds
  any of its sites.

## Consequences

- 3.1 reads one intake version with `IntakeService.get_version` and records
  which it generated from.
- A new fact is a field in `Intake` and its rule in `intake_gaps`, with no
  migration. A change to a fact's meaning raises `format_version` and needs a
  migration of stored intakes when they are read, as site files have.
- The team app's form has to say the three states apart for each fact; the
  [Intake](../reference/intake.md) reference says how.
- Generated TypeScript types make fields with defaults required: a client of
  the API sends `format_version: 1`.
