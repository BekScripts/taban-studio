# solise-domain

Solise Digitals business logic, kept free of I/O.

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

TODO: state what belongs in this package and what does not.
