# taban-api-clients

Thin clients for the outside services and programs Taban Studio calls.

Agents working in this directory follow the repository-wide AGENTS.md plus the
`python-package` skill.

## Boundaries

Belongs here: thin, typed clients for outside HTTP services such as the Claude API and Netlify (request building, authentication, response parsing, and error mapping), and for outside programs such as the static site builder (starting it, limiting it, and reading what it reports).

Must not be here: decisions about what to call and when (those are workflows in `taban-services`), persistence (`taban-data-access`), and business rules (`taban-domain`).

## Public API

`src/taban_api_clients/__init__.py` is the only supported import surface. Adding to
`__all__` is a contract; removing from it is a breaking change.

## Dependencies

May depend on: `taban_domain` only. It must not import `taban_data_access` (an independent sibling), `taban_services`, or the `taban_studio` app.

`import-linter` enforces this in `make check`. A change to this rule is a
change to ADR 0004, not a local exception.
