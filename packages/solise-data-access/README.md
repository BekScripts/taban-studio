# solise-data-access

Persistence for Solise Digitals data.

## Use

```python
from solise_data_access import something
```

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["solise-data-access"]

[tool.uv.sources]
solise-data-access = { workspace = true }
```

## Boundaries

TODO: state what belongs in this package and what does not.
