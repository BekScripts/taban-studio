# @solise/api-client

A typed client for the Solise Digitals API. **Generated: never edit
`src/generated/` by hand.**

```ts
import { createApiClient } from "@solise/api-client";

const api = createApiClient({
  baseUrl,
  getAccessToken: () => session?.access_token,
});
const { data, error } = await api.GET("/v1/me");
```

`make contracts` exports the FastAPI app's OpenAPI spec to
`contracts/openapi.json`, then runs `scripts/generate.ts` here, which writes
`src/generated/openapi.ts` with openapi-typescript. `make check` fails if it
is stale. To add a route, follow the `api-endpoint` skill.

`createApiClient` wraps openapi-fetch. It asks `getAccessToken` before every
request and sends the token as `Authorization: Bearer …`. Every error comes
back as a typed `Problem`; switch on its `code`.

The tests include an end-to-end check: `src/api.test.ts` starts the real API
with `scripts/serve_test_api.py` (throwaway sign-in keys, 127.0.0.1 only) and
calls `GET /v1/me` with and without a token. It needs `uv` and the Python
environment, from `make setup`.

openapi-typescript 7.13.0 declares a peer of TypeScript ^5 and the workspace
runs TypeScript 6, so `pnpm install` warns about it. It is built on the
TypeScript compiler API: after any TypeScript upgrade, run `make contracts`
and `make check-web` (ADR 0019).

**Does not:** sign anyone in (that is Supabase, in the team app), refresh
tokens, retry, or hold anything written by hand except `src/index.ts`, the
tests and the generator script. Nothing outside this package imports
`openapi-fetch` or `src/generated/`; ESLint enforces it.
