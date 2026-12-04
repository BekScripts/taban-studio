# solise-data-access

Persistence for Solise Digitals: database repositories, migrations, and file storage.

Agents working in this directory follow the repository-wide AGENTS.md plus the
`python-package` skill.

## Boundaries

Belongs here: reading and writing the database and file storage: repository implementations of the protocols in `solise-domain`, migrations, and storage adapters.

Must not be here: business rules (those go in `solise-domain`), calls to outside HTTP services (`solise-api-clients`), and workflows that combine several steps (`solise-services`).

## Public API

`src/solise_data_access/__init__.py` is the only supported import surface. Adding to
`__all__` is a contract; removing from it is a breaking change.

## Dependencies

May depend on: `solise_domain` only. It must not import `solise_api_clients` (an independent sibling), `solise_services`, or the `solise_digitals` app.

`import-linter` enforces this in `make check`. A change to this rule is a
change to ADR 0004, not a local exception.
