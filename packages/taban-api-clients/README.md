# taban-api-clients

Thin clients for the outside services and programs Taban Studio calls.

## Use

```python
import httpx2

from taban_api_clients import AuthServiceUnavailableError, SupabaseAuthClient

async with httpx2.AsyncClient() as http:
    keys = await SupabaseAuthClient(http, "https://<ref>.supabase.co").fetch_jwks()
```

| Client | Does |
| --- | --- |
| `NetlifyClient` | Netlify's API for publishing, implementing `PublishTarget`: create a hosting site, deploy an output folder by file digest (uploading only what Netlify asks for), read, restore, and delete a draft deploy. Takes the token as an argument. Opens the folder without following any link, and never reads outside it. Time limits per try and per deploy, bounded retries (never for an ambiguous create), no redirects, answer and upload size limits. Raises the `taban_domain` publish errors, never with the token or a response body. See `docs/reference/netlify-client.md`. |
| `NodeSiteBuilder` | Runs the static site builder (`web/apps/builder`) with Node in a work folder, implementing `SiteBuilder`. A fresh environment holding only `PATH` (Node's and uv's folders), `HOME` and a few settings, never this process's secrets; a time limit after which the whole process group gets SIGTERM, then SIGKILL; a JavaScript heap limit; libvips and Node limited to two threads each. Returns a `BuilderResult` for every ending, built, refused, invalid, crashed or timed out, with the builder's reasons from its JSON report and a log capped at 64 KiB with the work folder's path replaced by `<work>`. The log may quote the site file: it is stored, never logged. |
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

**Belongs here:** thin, typed clients for outside HTTP services such as the Claude API and Netlify (request building, authentication, response parsing, and error mapping), and for outside programs such as the static site builder (starting it, limiting it, and reading what it reports).

**Does not belong here:** decisions about what to call and when (those are workflows in `taban-services`), persistence (`taban-data-access`), and business rules (`taban-domain`).

**May depend on:** `taban_domain` only. It must not import `taban_data_access` (an independent sibling), `taban_services`, or the `taban_studio` app.
