# solise-domain

The Solise Digitals site file format and business rules, with no I/O.

## Use

```python
from solise_domain import something
```

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["solise-domain"]

[tool.uv.sources]
solise-domain = { workspace = true }
```

## Boundaries

**Belongs here:** the site file models; rules about clients, sites, versions and publishing that need no I/O; and the interfaces (for example repository protocols) that the outer packages implement.

**Does not belong here:** anything that touches a database, file storage, the network, the clock or the environment. Implementations of the interfaces declared here belong in `solise-data-access` or `solise-api-clients`.

**May depend on:** nothing else in this repo. `solise_domain` is the innermost layer; every other package may import it, and it imports none of them.
