# services

Shared services for Solise Digitals.

## Use

```python
from services import something
```

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["services"]

[tool.uv.sources]
services = { workspace = true }
```

## Boundaries

TODO: state what belongs in this package and what does not.
