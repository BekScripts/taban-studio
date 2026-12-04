# solise-api-clients

Clients for the external HTTP services Solise Digitals calls.

## Use

```python
from solise_api_clients import something
```

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["solise-api-clients"]

[tool.uv.sources]
solise-api-clients = { workspace = true }
```

## Boundaries

TODO: state what belongs in this package and what does not.
