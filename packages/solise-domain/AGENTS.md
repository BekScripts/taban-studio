# solise-domain

The Solise Digitals site file format and business rules, with no I/O.

Agents working in this directory follow the repository-wide AGENTS.md plus the
`python-package` skill.

## Boundaries

Belongs here: the site file models; rules about clients, sites, versions and publishing that need no I/O; and the interfaces (for example repository protocols) that the outer packages implement.

Must not be here: anything that touches a database, file storage, the network, the clock or the environment. Implementations of the interfaces declared here belong in `solise-data-access` or `solise-api-clients`.

## Public API

`src/solise_domain/__init__.py` is the only supported import surface. Adding to
`__all__` is a contract; removing from it is a breaking change.

## Dependencies

May depend on: nothing else in this repo. `solise_domain` is the innermost layer; every other package may import it, and it imports none of them.

`import-linter` enforces this in `make check`. A change to this rule is a
change to ADR 0004, not a local exception.
