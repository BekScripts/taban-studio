# 0004. Layer the four Python packages and enforce it with import-linter

- Status: Accepted
- Date: 2026-12-03

## Context

The Python side does four kinds of work: pure rules and the site file models;
persistence; calls to outside services (the Claude API, Netlify); and workflows
that combine them (generate a site, process an upload, publish). The template
gives each shared package its own directory, but says nothing about which may
import which.

[ADR 0002](0002-use-uv-workspaces.md) records the gap: uv cannot enforce import
boundaries, so the dependency direction was "held up by review". With a coding
agent writing most of the code, review alone is too weak. A shortcut import
looks harmless in a diff, and once it lands, others build on it.

## Decision

We will keep four packages, in fixed layers:

```
solise_digitals       →  any package
solise_services       →  solise_data_access, solise_api_clients, solise_domain
solise_data_access    →  solise_domain
solise_api_clients    →  solise_domain
solise_domain         →  nothing in this repo
```

`solise_data_access` and `solise_api_clients` are independent siblings: neither
imports the other. `solise_domain` declares the interfaces it needs (for example
a repository protocol), and the outer packages implement them.

We will enforce this with [import-linter](https://import-linter.readthedocs.io/),
configured in the root `pyproject.toml` with two contracts:

- a `layers` contract over the five top-level modules, with the two siblings
  declared independent (`solise_data_access | solise_api_clients`);
- a `forbidden` contract so no package imports `solise_digitals`.

`make imports` runs it, `make check` (and so CI) includes it, and a violation
fails the build.

## Alternatives considered

**Review only.** This is the template's position. It loses for the reason
above: nothing catches a violation until a person notices it.

**One package with internal modules.** It has the fewest moving parts, but no
boundary is visible in metadata, and nothing stops the persistence code from
calling an HTTP client.

**More, smaller packages now** (separate packages for media, generation and
publishing). This is premature. There is no code yet, and splitting
`solise-services` later is one brief's work. The roadmap names its growth as a
risk to watch, not something to pre-empt.

**Ruff's banned-import rules** (`flake8-tidy-imports`). These are per-module bans
only. They cannot express "these two are independent siblings in one layer", and
each new package would need its own ban list.

**Other architecture linters** (for example tach). They are viable, but
import-linter is mature, configured in `pyproject.toml`, has a layers contract
with independent siblings built in, and is a single dev dependency.

## Consequences

- A wrong-direction import fails `make check` with the offending line, before
  review. Task 0.1 demonstrated this with a deliberate `solise_domain` →
  `solise_data_access` import.
- `solise_domain` must stay free of I/O, so anything that needs a database or
  network goes behind a protocol there. That is more ceremony up front, and in
  return the core can be tested without fakes.
- `solise_services` is where the workflows land, so it is the package most likely
  to grow into a catch-all. When it does, split it by a brief, not ad hoc.
- import-linter sees static imports only. An `importlib.import_module` call can
  bypass it; review still has to catch that.
- Changing the layers means changing this decision. Supersede this ADR; never
  add a local exception to the contract.
