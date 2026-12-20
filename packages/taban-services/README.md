# taban-services

Solise Digitals use cases that combine the domain, persistence, and outside clients.

## Use

```python
from taban_services import something
```

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["taban-services"]

[tool.uv.sources]
taban-services = { workspace = true }
```

## Boundaries

**Belongs here:** use cases that combine the other packages, such as generating a site, processing an upload, and publishing.

**Does not belong here:** HTTP routes, authentication and wiring (those go in the `solise_digitals` app), raw database or HTTP code (push it down into `taban-data-access` or `taban-api-clients`), and rules that need no I/O (`taban-domain`).

**May depend on:** `taban_data_access`, `taban_api_clients` and `taban_domain`. It must not import the `solise_digitals` app; only the app sits above it.
