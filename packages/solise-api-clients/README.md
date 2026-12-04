# solise-api-clients

Thin clients for the outside HTTP services Solise Digitals calls.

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

**Belongs here:** thin, typed clients for outside HTTP services such as the Claude API and Netlify: request building, authentication, response parsing, and error mapping.

**Does not belong here:** decisions about what to call and when (those are workflows in `solise-services`), persistence (`solise-data-access`), and business rules (`solise-domain`).

**May depend on:** `solise_domain` only. It must not import `solise_data_access` (an independent sibling), `solise_services`, or the `solise_digitals` app.
