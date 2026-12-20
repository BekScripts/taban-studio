# taban-api-clients

Thin clients for the outside HTTP services Solise Digitals calls.

## Use

```python
import httpx2

from taban_api_clients import AuthServiceUnavailableError, SupabaseAuthClient

async with httpx2.AsyncClient() as http:
    keys = await SupabaseAuthClient(http, "https://<ref>.supabase.co").fetch_jwks()
```

| Client | Does |
| --- | --- |
| `SupabaseAuthClient` | Fetches a Supabase project's published signing keys (a JSON Web Key Set) with one 5-second deadline for the whole fetch, no redirects, and a 64 KiB cap. Raises `AuthServiceUnavailableError` on any failure; the message never includes the response body. |

A client takes its `httpx2.AsyncClient` from the caller, who owns and closes
it. Only the app's composition root (`create_app`) constructs clients.

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["taban-api-clients"]

[tool.uv.sources]
taban-api-clients = { workspace = true }
```

## Boundaries

**Belongs here:** thin, typed clients for outside HTTP services such as the Claude API and Netlify: request building, authentication, response parsing, and error mapping.

**Does not belong here:** decisions about what to call and when (those are workflows in `taban-services`), persistence (`taban-data-access`), and business rules (`taban-domain`).

**May depend on:** `taban_domain` only. It must not import `taban_data_access` (an independent sibling), `taban_services`, or the `solise_digitals` app.
