---
type: reference
title: Netlify client
---

# Netlify client

`NetlifyClient` in `taban-api-clients` is the Netlify implementation of
`taban_domain.PublishTarget` (`taban_domain/publishing.py`). Nothing in the app
constructs it yet. Netlify publishing (task 4.3, #48) adds the token setting
and the wiring.

It doesn't yet set the optional `live`, `deploy_id` and `nothing_changed`, so
[publishing](publishing.md) would record more of its answers as `unknown`, and
never a rollback as `ready`. That is #48's too.

## Endpoints

All requests go to `https://api.netlify.com/api/v1`, with
`Authorization: Bearer <token>`. The client uses six endpoints of Netlify's
[API reference](https://open-api.netlify.com/) (spec version 3.2.0) and no
others. The deploy flow follows Netlify's
[Get started guide](https://docs.netlify.com/api/get-started/), under "File
digest method".

| Method | Uses | Endpoint |
| --- | --- | --- |
| `create_site` | [createSite](https://open-api.netlify.com/#tag/site/operation/createSite) | `POST /sites`, body `{"name": …}` only |
| `deploy` | [createSiteDeploy](https://open-api.netlify.com/#tag/deploy/operation/createSiteDeploy) | `POST /sites/{site_id}/deploys`, body `{"files": {path: sha1}, "draft": …, "async": true}` |
| `deploy` | [getSiteDeploy](https://open-api.netlify.com/#tag/deploy/operation/getSiteDeploy) | `GET /sites/{site_id}/deploys/{deploy_id}`, to poll |
| `deploy` | [uploadDeployFile](https://open-api.netlify.com/#tag/file/operation/uploadDeployFile) | `PUT /deploys/{deploy_id}/files/{path}`, `application/octet-stream` |
| `get_deploy` | [getSiteDeploy](https://open-api.netlify.com/#tag/deploy/operation/getSiteDeploy) | `GET /sites/{site_id}/deploys/{deploy_id}` |
| `restore_deploy` | [restoreSiteDeploy](https://open-api.netlify.com/#tag/deploy/operation/restoreSiteDeploy) | `POST /sites/{site_id}/deploys/{deploy_id}/restore` |
| `delete_draft_deploy` | [getSiteDeploy](https://open-api.netlify.com/#tag/deploy/operation/getSiteDeploy), then [deleteSiteDeploy](https://open-api.netlify.com/#tag/deploy/operation/deleteSiteDeploy) | `DELETE /sites/{site_id}/deploys/{deploy_id}`, only when the deploy is a draft |

Not used: any DNS, domain, email, account, team, member, hook, environment
variable, function or billing endpoint. Netlify's `rollbackSiteDeploy` is not
used either: it goes to a deploy the client cannot see, while restore names one.

## Deploy states

| Netlify's `state` | `SiteDeploy.state` |
| --- | --- |
| `ready` | `ready` |
| `error`, `rejected` | `failed` |
| anything else | `pending` |

`SiteDeploy.address` is Netlify's `deploy_ssl_url`: the address of that deploy
alone, which is a draft's preview link. `HostingSite.address` is the site's
`ssl_url`. Both must be https addresses with a host and no path. They are
returned as data and never requested.

## A deploy, step by step

1. **Read the folder**, before any request.
   - The folder must not be a link itself. It is opened once with `O_DIRECTORY | O_NOFOLLOW`.
   - It is walked through that descriptor with `os.fwalk(follow_symlinks=False)`.
   - A link anywhere is refused, even one that leads back inside, as is anything other than a folder or a regular file.
   - A name holding `#`, `?`, `\` or NUL, or one that is not UTF-8, is refused.
   - Each file's SHA-1 is computed.
2. **Create the deploy**, with every path (with a leading `/`) and its SHA-1, `draft`, and `async: true`.
3. **Poll** while the state is `new` or `preparing`, then read `required`.
   - `error` or `rejected` ends the deploy as `failed`.
   - `ready` with no `required` means nothing to upload.
   - Any other state without `required` is an error.
4. **Upload** each requested SHA-1 once, from one path that has it.
   - Each file is opened again through the folder's descriptor, one folder at a time, each with `O_NOFOLLOW`.
   - It must still be a regular file, of the same size, with the same SHA-1. A folder swapped for a link since step 1 therefore cannot lead a read outside.
5. **Poll** until the state is `ready` or failed.

`deploy_seconds` limits everything from step 2 on: each request, each retry and
each pause.

| The time runs out… | Result |
| --- | --- |
| before creating the deploy returns | `PublishFailedError`: the deploy may have been created |
| before every requested file is uploaded | `PublishFailedError` naming the deploy, which is left unfinished. No other deploy is started |
| after the uploads | the deploy, `pending` |

## Requests

- **Every request** has a time limit for each try, a limit on the size of its answer, and never follows a redirect.
- **Addresses.** Every URL is built from the client's own `base_url` and ids that match `[A-Za-z0-9-]{1,64}`. Never from the HTTP client's base URL, or from an address Netlify sent.
- **Parsing.** Answers are parsed strictly: unknown fields are ignored, and a missing or wrongly typed field is `PublishUnexpectedError`.
- **The token** goes only in `Authorization`.

| Answer | Retried? | Error once tries run out |
| --- | --- | --- |
| 2xx | no | |
| 3xx | no | `PublishUnexpectedError` |
| 401, 403 | no | `PublishNotAuthorisedError` |
| 404 | no | `PublishNotFoundError` |
| 429 | yes | `PublishRateLimitedError`, with `retry_after` |
| 500, 502, 503, 504 | yes, except when creating a site or a deploy | `PublishFailedError` |
| other 4xx | no | `PublishUnexpectedError` |
| could not connect | yes | `PublishFailedError` |
| timed out, or another transport failure | yes, except when creating a site or a deploy | `PublishFailedError` |
| answer not JSON, too large, or missing a field | no | `PublishUnexpectedError` |

When creating a site or a deploy fails without a retry, the message says the
site or deploy may have been created and must be checked before trying again.

The pause before a retry is:
1. `Retry-After` (seconds, or an HTTP date);
2. otherwise, for a 429, the time until `X-RateLimit-Reset`;
3. otherwise 1, 2, then 4 seconds.

A pause longer than `max_retry_wait` ends the request at once. Netlify allows
500 requests a minute, and 3 deploys a minute and 100 a day.

No error message holds the token, a URL or header Netlify sent, or a response
body. The client logs nothing.

## Limits

| Option | Default |
| --- | --- |
| `request_seconds` (one try) | 30 |
| `deploy_seconds` | 600 |
| `poll_seconds` | 2 |
| `max_attempts` (tries, including the first) | 4 |
| `max_retry_wait` | 60 seconds |
| `max_response_bytes` | 4 MiB |
| `max_files` | 20,000 |
| `max_file_bytes` | 50 MiB |
| `max_total_bytes` | 1 GiB |

Netlify's documentation gives no limit on file size. These limits are Taban
Studio's.

## Tests

`packages/taban-api-clients/tests/test_netlify.py` tests the client against an
in-memory fake of the six endpoints, behind `httpx2.MockTransport`. The fake
checks the scheme, host, path and bearer token of every request, and that the
token appears nowhere else in it. The token is the obvious fake
`fake-token-not-real`.

`packages/taban-api-clients/tests/conftest.py` turns real network access off
for every test in the package: httpx2's default transports and the socket
calls under them raise.
