# solise-services

Solise Digitals use cases that combine the domain, persistence, and outside clients.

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

**Belongs here:** use cases that combine the other packages, such as generating a site, processing an upload, and publishing.

**Does not belong here:** HTTP routes, authentication and wiring (those go in the `solise_digitals` app), raw database or HTTP code (push it down into `solise-data-access` or `solise-api-clients`), and rules that need no I/O (`solise-domain`).

**May depend on:** `solise_data_access`, `solise_api_clients` and `solise_domain`. It must not import the `solise_digitals` app; only the app sits above it.
