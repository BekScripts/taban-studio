# 0018. API sign-in: Supabase tokens checked against published keys, and a team list

- Status: Accepted. "Over https unless it is loopback" superseded by
  [ADR 0023](0023-home-server-hosting.md)
- Date: 2026-12-18

## Context

The team app (task 2.2) talks to the API for everything, and only members of
the Solise team may use it. Signing in is Supabase's job (ADR 0005): it
issues each signed-in user a short-lived access token, a JSON Web Token
(JWT). The API's job is to refuse any request that does not carry a valid
token for a team member. Every later route inherits whatever is decided
here, and a mistake here exposes client data.

Four questions had to be settled:

1. How the API knows a token is genuine.
2. What "on the team" means before the data model exists (task 2.3).
3. What a new route gets by default.
4. What happens when the checks themselves cannot run.

## Decision

**Tokens are checked against the project's published public keys.** Supabase
signs access tokens with a private key and publishes the public half as a
JSON Web Key Set at `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`. The API
fetches that set (`SupabaseAuthClient` in `solise-api-clients`), so it holds
no secret. In order, a token must:

- arrive as exactly one `Authorization: Bearer <token>` header of at most 8 KiB;
- name an algorithm in the allowlist **ES256, RS256**. `none` and every
  shared-secret HMAC are refused;
- name, by `kid`, a published key fit to verify, whose type matches the
  algorithm;
- have a valid signature, the configured `iss` and `aud`, and `exp`, `iat`
  and `sub`, with 30 seconds of clock skew allowed for `exp`, `nbf` and `iat`;
- carry Supabase's `role: authenticated` (not `anon` or `service_role`), a
  UUID `sub`, a non-empty `email`, and not `is_anonymous: true`.

**The API filters the published keys itself.** It keeps a key only if:

- it has a `kid`;
- it is EC on P-256, or RSA of at least 2048 bits;
- its `use` is absent or `sig`, and its `key_ops` is absent or includes `verify`.

It never keeps a symmetric (`oct`) key. PyJWT's own `PyJWKSet` keeps
encryption keys, symmetric keys and other curves, so it is not trusted to
choose.

**Keys are cached, and fetching fails closed.**

- Keys are trusted for 10 minutes.
- A token naming an unknown `kid` triggers an immediate refetch, at most once
  every 30 seconds.
- One fetch runs at a time, and its waiters share the result.
- After a failed fetch, none starts for 10 seconds.
- The fetch has one 5-second deadline, follows no redirects and reads at most
  64 KiB.
- If no usable key can be had, the request gets 503.
- Any exception from the key source counts as a failed fetch, never a 500.

**The team is a list behind an interface.**

- `TeamDirectory` in `solise-domain` answers `role_of(user_id)` (`admin` or
  `member`, or nobody). It is async, so a database-backed directory (task 2.3)
  fits behind it.
- Until then, `StaticTeamDirectory` in `solise-data-access` reads
  `TEAM_MEMBERS` from the settings.
- The directory is asked on every request, and the answer is never cached.

The signed-in member reaches handlers as a `Teammate` (`user_id`, `email`,
`role`). It is not called `TeamMember` because the site file already has a
`TeamMember`: a person on a client's team page. Two models with one name in
`solise_domain` would be confused sooner or later.

**Protection is the default.**

- Every route mounts under `/v1`, whose router depends on `current_member`.
- `/health` is the only public route (`PUBLIC_PATHS`).
- FastAPI's own `/docs`, `/redoc` and `/openapi.json` are turned off; the spec
  is a file in `contracts/` instead (ADR 0019).
- Tests walk every served route and fail if any other route is public, or if
  they meet a kind of route they cannot inspect.

**The caller learns little; the log learns what happened.** A refusal is one
of five codes:

| Code | Status | The client should |
| --- | --- | --- |
| `auth.token_missing` | 401 | sign in |
| `auth.token_invalid` | 401 | sign in |
| `auth.token_expired` | 401 | refresh the session |
| `auth.not_team_member` | 403 | show "not on the team" |
| `auth.unavailable` | 503 | retry later; never sign out |

The exact reason (`bad_signature`, `wrong_audience`, `keys_unreachable`,
and so on) goes to the log only. A token never goes to the log or into an
error:

- refusals log the reason, not the exception text;
- tracebacks are plain, never with frame variables;
- a log processor redacts anything shaped like a JWT.

**Settings fail fast.**

- `SUPABASE_URL`, `AUTH_ISSUER` and `AUTH_AUDIENCE` are set together or not
  at all. All three empty is the safe default: every protected route answers
  503.
- The URL must be the bare project URL, over https unless it is loopback.
- No setting or variable can swap the key source or the team for a fake.
  Only `create_app`'s arguments can, and tests are the only callers that use
  them.

## Limits

These follow from the design. They are accepted for an internal tool used by
a handful of people.

- **A token works until it expires, even after sign-out.** The API checks
  signatures, not Supabase's session table. Supabase's default access token
  lifetime is one hour, and it is set in the Supabase project.
- **Removing someone from `TEAM_MEMBERS` takes effect when the API restarts,**
  until task 2.3 moves the team into the database. The team check itself runs
  on every request, so from 2.3 a removal takes effect on the next request.
- **A revoked signing key can stay trusted for up to 10 minutes here,** on top
  of however long Supabase's own edge cache serves the old key set.
- **If Supabase's key endpoint is down for longer than the cache, the API
  refuses everyone** (503) until it is back. That is failing closed, by design.

## Alternatives considered

**A shared HS256 secret copied into the app.** This is how Supabase's legacy
JWTs work. The secret would sit in every environment that runs the API, and
anyone holding it can mint tokens. Supabase now signs with asymmetric keys
and publishes them, so there is nothing to copy.

**Calling Supabase's `/auth/v1/user` on every request.** This would catch
sign-out at once. But every request would make a network call to Supabase,
adding its latency and its outages to every route, and the team app makes
many small requests. If instant revocation is ever needed, it is better added
as a session check on sensitive routes.

**PyJWT's `PyJWKClient`.** It fetches keys with blocking urllib, sets no limit
on refreshes for unknown `kid`s (a flood of made-up ids would hammer Supabase),
keeps keys unfit to verify, and would put an outside HTTP call outside
`solise-api-clients`. Only PyJWT's decoding is used.

**python-jose.** No release since May 2025, and it pulls in `ecdsa`, `rsa` and
`pyasn1`. **joserfc and Authlib** are sound but less used, or more library
than one job needs.

**A team role in Supabase's own app metadata.** It would put team membership
in the token, so removing someone would wait for their token to expire, and
the team would live in two places once task 2.3 adds a database table.

**401 instead of 503 when keys cannot be fetched.** A 401 tells the team app
to sign the user out, so an outage at Supabase would look like everyone's
session ending.

## Consequences

- The API holds no credential for sign-in, and no secret to rotate.
- Every route is protected unless someone adds it to `PUBLIC_PATHS` on
  purpose. A test fails if any other route is public.
- Task 2.3 implements `TeamDirectory` against the database and wires it in
  `app.py`. Nothing else changes.
- The API depends on Supabase's key endpoint being reachable at least once
  every 10 minutes. When it is not, everyone is refused until it is.
- The route guard walks `fastapi.routing.iter_route_contexts`, which is
  FastAPI internals. A FastAPI upgrade that removes it means rewriting the
  guard, never deleting it.
- The limits above are real. Revisit them if the API is ever used by anyone
  outside the team.
