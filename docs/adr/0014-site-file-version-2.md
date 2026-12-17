# 0014. Site file version 2: business kind and how it serves customers

- Status: Accepted
- Date: 2026-12-17

## Context

Until task 1.8a the site file assumed a tradesperson who travels to the
customer. The tool serves every kind of local business, and a restaurant or
a salon is the opposite: customers come to it. The site file had no way to
say so, so it could not decide whether a site shows an address and
directions or the places the business works.

Task 1.8a adds two facts to `business`:

- `kind`: what kind of business it is (`trade`, `beauty`, `food` and so on);
- `serves`: `at_location`, `on_site` or `both`.

It also makes two existing facts depend on `serves`: an address is required
when customers come to the business, and at least one service area is
required when it goes to them.

The brief expected all of this to fit in version 1, since most of it is new.
The `site-schema-change` skill's test is narrower than "is it new?", and it
decides:

> Would a file that is valid today become invalid, or change meaning?

Here it would, in three ways:

1. **Required fields with no safe default.** `kind` and `serves` are
   required, and every version 1 file lacks both. There is no value that is
   right for every existing file: defaulting `serves` to `on_site` would hide
   the address of a business customers visit; defaulting to `at_location`
   would require an address many files do not have.
2. **A rule that tightens.** In version 1 `service_areas` could be empty for
   any business. In version 2 it needs at least one entry when the business
   goes to its customers.
3. **A rule that only a new field can satisfy.** An address is now required
   when `serves` is `at_location` or `both`.

Any one of these makes some version 1 file invalid under the new models. So
the format changes version, and old files are upgraded, not rejected.

## Decision

The site file moves to `schema_version` 2. One migration upgrades a version
1 file. It never mutates its input, and it changes only what version 2
needs:

- **`kind` becomes `other`.** The migration never guesses a kind from the
  free-text `trade` ("plumber", "hair salon"). The team sets the real kind
  when they next open the site.
- **`serves` is read from what the file already shows**, so the site renders
  as it did before:

  | The version 1 file has | `serves` becomes |
  | --- | --- |
  | an address and service areas | `both` |
  | an address and no service areas | `at_location` |
  | service areas and no address | `on_site` |
  | neither | `on_site`, with one placeholder service area |

- **The last case** gets the placeholder "Owner to confirm the places the
  business serves". The file still opens and builds in preview, where the
  placeholder shows as a badge. Publishing is refused until someone states
  where the business works. That is the honesty rule's answer to a fact
  that was never collected: a flagged placeholder, never a guess.

All samples in `contracts/examples/` and every fixture are written at
version 2. Copies of the version 1 samples and fixtures are kept in
`packages/solise-domain/tests/data/v1/`, and tests check that:

- each migrates and validates;
- a version 2 file passes through unchanged;
- a migrated file with the placeholder area builds in preview and is
  refused in publish.

The generated JSON Schema pins version 2, so ajv rejects a version 1 file.
Python, which reads every site file first, migrates it. The builder renders
what Python returns, so a version 1 file still builds.

## How later changes should decide

Use the same three questions for every future schema change:

1. Is there a new required field with no value that is right for every
   existing file?
2. Does a rule now reject something it used to accept (a longer minimum,
   a narrower pattern, a list that may no longer be empty)?
3. Can a new rule only be satisfied by data old files cannot have?

Any "yes" means a new version and a migration. A migration may copy, derive
or move what a file already says, and it may add a flagged placeholder. It
never invents a fact.

## Alternatives considered

- **Keep version 1, make `kind` and `serves` optional with defaults, and
  drop the service area rule.** Rejected: the site would then assume, not
  state, where a business meets its customers. That is the assumption this
  task exists to remove.
- **Default `serves` to `on_site` for every old file.** Rejected: it would
  silently hide the address of every old file that showed one.
- **Infer `kind` from `trade`.** Rejected: a guess about a client's
  business, and wrong often enough ("salon and spa", "mobile mechanic") to
  mislead.

## Consequences

- Every sample, fixture and test that wrote `schema_version: 1` now writes
  2. The site file reference page shows version 2.
- The migration chain now does real work on every version 1 file.
  Version 3 will add one function to `MIGRATIONS`, as this one did.
- There were no stored client files when this changed. Once the studio app
  stores site files (task 2.3), a version change will also need a plan for
  the files in the database.
