# solise-services

Solise Digitals use cases that combine the domain, persistence, and outside clients.

Agents working in this directory follow the repository-wide AGENTS.md plus the
`python-package` skill.

## Boundaries

Belongs here: use cases that combine the other packages, such as generating a site, processing an upload, and publishing.

Must not be here: HTTP routes, authentication and wiring (those go in the `solise_digitals` app), raw database or HTTP code (push it down into `solise-data-access` or `solise-api-clients`), and rules that need no I/O (`solise-domain`).

## Public API

`src/solise_services/__init__.py` is the only supported import surface. Adding to
`__all__` is a contract; removing from it is a breaking change.

## Dependencies

May depend on: `solise_data_access`, `solise_api_clients` and `solise_domain`. It must not import the `solise_digitals` app; only the app sits above it.

`import-linter` enforces this in `make check`. A change to this rule is a
change to ADR 0004, not a local exception.
