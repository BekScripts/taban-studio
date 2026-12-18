# 0019. API errors as problem details, and a client generated from the spec

- Status: Accepted
- Date: 2026-12-18

## Context

Every screen of the team app (task 2.2) calls the API. Two things every
client of the API depends on are expensive to change once screens exist:

1. what an error looks like, because every screen handles them;
2. how the web side gets types for the API, because every call uses them.

The two sides share no source code (ADR 0003). The only things that cross are
generated files in `contracts/`, checked for freshness by `make check`.

## Decision

**Every error is an RFC 9457 problem**, served as `application/problem+json`:

```json
{"title": "Unauthorized", "status": 401, "code": "auth.token_expired",
 "detail": "Your session has expired. Sign in again.",
 "request_id": "3f9c2b7e8a1d4c60b5e2f71a9d0c4e18"}
```

- `type` is left out, which RFC 9457 reads as `about:blank`, so `title` is the
  HTTP reason phrase. Titles use RFC 9110's names, because Python's change
  between versions.
- `code` is the stable, machine-readable name: an enum in the spec, so a union
  in TypeScript that a screen can switch on exhaustively. A new kind of failure
  adds an `ErrorCode` member.
- `detail` is a plain message for a person. It never includes a credential, a
  submitted value, or anything internal.
- `request_id` matches the `X-Request-ID` header on every response.
- `errors` appears only on `request.invalid`. Each entry has a `location` in
  the site file's form (`body.pages[0].heading`), pydantic's error `code` and a
  message. The value sent is never echoed.

**Every failure path goes through the same shape:**

- routes raise `ApiError`;
- validation, unknown routes, wrong methods and other HTTP exceptions are
  translated by handlers;
- an unexpected exception becomes a generic 500 with only the request id. It
  is turned into a response in a plain ASGI middleware, because Starlette's
  own 500 handler runs outside user middleware and would lose the
  `X-Request-ID` header.

**The OpenAPI spec is a contract file.**

- `make contracts` writes `contracts/openapi.json` from the app, built from
  default settings that read neither the environment nor `.env`.
- Every 4xx and 5xx response is documented as `application/problem+json` with
  the `Problem` schema. FastAPI's own validation-error schema is removed.
- Operation ids are the handler names, and a test holds them unique.

**The web client is generated from that file**, into `@solise/api-client`:

- **openapi-typescript 7.13.0** writes the types (`src/generated/openapi.ts`);
- **openapi-fetch 0.17.0** is the runtime: a small typed `fetch` wrapper with
  one dependency.

Both are pinned exactly. `createApiClient` asks for the access token before
every request and sends it as a bearer token. An error comes back typed as
`Problem`. Nothing outside the package imports `openapi-fetch` or the generated
file; ESLint enforces it.

**The generator has a known mismatch, recorded here:**

- openapi-typescript 7.13.0 declares a peer of **TypeScript `^5.x`**, while
  the workspace runs **TypeScript 6.0.3**. `pnpm install` prints a peer
  warning. It is left visible, not silenced globally.
- There has been **no upstream release since 2026-02-11**.
- The generator is **built on the TypeScript compiler API**, so any TypeScript
  upgrade must re-test it: run `make contracts`, confirm the generated file is
  unchanged or still type-checks, and run `make check-web`.
- If it breaks, or stays unmaintained, the fallback is
  **@hey-api/openapi-ts** (0.99.0, which npm dates 2026-06-22). It declares
  TypeScript 6 and generates a full SDK with its own bundled fetch client,
  but it is pre-1.0, its output is larger, and it often makes breaking changes.

It was tried before the decision: a typed `GET /v1/me` type-checked under the
workspace's strict settings with TypeScript 6.0.3, with the error narrowed to
`Problem` and the data to `Me`.

## Alternatives considered

**FastAPI's default errors** (`{"detail": …}`, with a list of pydantic errors
for validation). The shape differs by failure, carries no stable code, and
echoes the submitted value in validation errors.

**A custom error shape.** Problem details is a standard the team app's HTTP
tooling and future integrations already understand. The extension members
(`code`, `request_id`, `errors`) cover what it lacks.

**Hand-written TypeScript types for the API.** They drift silently. A
generated client fails `make check` the moment a route changes without
regenerating.

**@hey-api/openapi-ts now.** It is actively released and declares TypeScript 6,
but it is pre-1.0 with frequent breaking changes and generates much more code
for two routes. It stays the named fallback.

**orval.** It is heavier, and built around framework integrations (React Query,
SWR) the team app has not chosen.

## Consequences

- A screen handles every error the same way, by `code`, and a new code reaches
  TypeScript on the next `make contracts`.
- Every route change needs `make contracts`, and `make check` fails until it
  runs.
- The web tests now need Python: `@solise/api-client`'s end-to-end test starts
  the real API with `scripts/serve_test_api.py`. The manual CI web job
  installs uv.
- A TypeScript upgrade carries an extra step: re-test the generator.
- The generator's peer warning shows on every `pnpm install` until upstream
  releases, or the fallback is adopted.
