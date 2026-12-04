# solise-services

Shared services for Solise Digitals.

## Use

```python
from solise_services import something
```

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["solise-services"]

[tool.uv.sources]
solise-services = { workspace = true }
```

## Boundaries

TODO: state what belongs in this package and what does not.
