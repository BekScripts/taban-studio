# 0006. Prefix Python packages with solise-

- Status: Accepted
- Date: 2026-12-03

## Context

`init-project` created four workspace packages with bare names: `domain`,
`data-access`, `api-clients` and `services`. All four are taken on PyPI;
`make check-name` reports each as "taken on PyPI, pick something more specific".

In a uv workspace, a member silently shadows a PyPI package of the same name.
Nothing fails today, but the day any dependency, direct or transitive, needs the
real `services` or `domain` from PyPI, uv resolves it to our package instead.
The failure then looks like an unrelated import error deep inside a third-party
library.

The template's `python-package` skill also said "no prefixes", which
contradicted its own advice that "a project prefix (`acme-billing`) is the usual
fix".

## Decision

We will prefix every Python package in this repo with `solise-`:

| Directory and distribution | Import |
| --- | --- |
| `solise-domain` | `solise_domain` |
| `solise-data-access` | `solise_data_access` |
| `solise-api-clients` | `solise_api_clients` |
| `solise-services` | `solise_services` |

The three-form naming rule is unchanged. The prefix is part of the name in all
three forms. Every new package runs `make check-name` first. The `python-package`
skill now allows a project prefix, and requires one when the bare name is taken.

## Alternatives considered

**Keep the bare names.** This is the shadowing risk described above. It also
means a name like `services` says nothing about whose services they are.

**More specific unprefixed names** (for example `site-domain`,
`site-persistence`). Each one would need its own availability check, would
still collide eventually, and would lose the visible grouping that a common
prefix gives.

**One namespace package** (`solise.domain`, `solise.services`). This is
idiomatic for some projects, but it breaks the template's three-form rule (the
directory, distribution and import forms would no longer derive mechanically),
and namespace packages complicate both the build backend configuration and
mypy.

**A shorter prefix** (`sd-`). It saves a few characters in exchange for a name
nobody would recognise.

## Consequences

- Imports are longer: `from solise_domain import …`. This is accepted.
- The names are free on PyPI today (`make check-name` passed for all four), and
  `Private :: Do Not Upload` stops any of them being uploaded by accident.
- Code, docs and examples that used the bare names were updated in the same
  change. ADR 0002 keeps its original `data-access` example, because accepted
  records are not edited.
