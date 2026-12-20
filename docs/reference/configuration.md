---
type: reference
title: Configuration
---

# Configuration

Every value the application reads from the environment. Defined as typed fields
on `Settings` in `src/solise_digitals/config.py`; nothing else in the codebase reads the
environment.

Values are read from environment variables, falling back to a `.env` file in the
working directory. Field names map to upper-case variables: `log_level` reads
`LOG_LEVEL`.

| Variable | Type | Default | Description |
| --- | --- | --- | --- |
| `ENVIRONMENT` | `local` \| `test` \| `staging` \| `production` | `local` | Deployment environment. |
| `LOG_LEVEL` | `DEBUG` \| `INFO` \| `WARNING` \| `ERROR` | `INFO` | Minimum level emitted. |
| `LOG_JSON` | bool | `false` | Emit JSON logs instead of console-formatted. |
| `API_HOST` | str | `127.0.0.1` | Interface the API server binds to. `make studio` sets it to `127.0.0.1` whatever `.env` says. |
| `API_PORT` | int, 1–65535 | `8000` | TCP port the API server listens on. |
| `SUPABASE_URL` | URL, or empty | empty | The Supabase project URL. Sign-in tokens are checked against the keys published at `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`. Must use `https`; plain http is accepted only on a loopback address, and only in the `local` and `test` environments, where the fake Supabase Auth runs. |
| `AUTH_ISSUER` | str | empty | The `iss` every sign-in token must carry, such as `https://<ref>.supabase.co/auth/v1`. |
| `AUTH_AUDIENCE` | str | empty | The `aud` every sign-in token must carry: `authenticated` for Supabase users. |
| `TEAM_MEMBERS` | JSON object: user id → `admin` \| `member` | `{}` | Who is on the team, until task 2.3 moves the team into the database. Read at startup. |

A field without a default is required: the process fails at startup if the
variable is absent.

`SUPABASE_URL`, `AUTH_ISSUER` and `AUTH_AUDIENCE` are set together or not at
all. All three empty is a safe default: the API starts, and every route but
`/health` answers 503 `auth.unavailable`. Some set and some empty stops the
API at startup, naming the missing ones. So does a `TEAM_MEMBERS` value that is
not a JSON object, holds a key that is not a UUID, or names a role other than
`admin` or `member`. None of these values is a secret: tokens are checked
against published public keys, so the API holds no shared key.

## Behaviour

`Settings` is frozen after construction and `extra="forbid"` rejects unknown
keyword arguments. Undeclared environment variables are ignored rather than
rejected — a typo'd variable name is silently unused.

`get_settings()` caches a single instance for the process lifetime. Tests call
`get_settings.cache_clear()` to reset it.

## The team app

The team app, `web/apps/studio`, has its own settings, read by
`web/apps/studio/src/settings.ts` alone, from the environment or from
`web/apps/studio/.env.local`. Every one stays on the team app's server: none
is sent to the browser, and there is no `NEXT_PUBLIC_` variable. The server
refuses to start, naming every wrong setting and never its value, if one is
missing or invalid.

| Variable | Type | Example | Description |
| --- | --- | --- | --- |
| `SUPABASE_URL` | bare URL | `https://<ref>.supabase.co` | The Supabase project the team app signs in with. https, unless both it and `STUDIO_ORIGIN` are loopback addresses (plain http on loopback is the fake Supabase Auth); no path, query, user name or password. |
| `SUPABASE_PUBLISHABLE_KEY` | str | `sb_publishable_…` | The project's publishable key, sent as `apikey` to Supabase Auth. |
| `SOLISE_API_URL` | URL | `http://127.0.0.1:8000` | Where the team app's server calls the API. https unless loopback. |
| `STUDIO_ORIGIN` | bare URL | `http://127.0.0.1:3000` | The team app's own origin, as the browser sees it. Posts from any other origin are refused, and redirects are built on it. https unless loopback. |

`NODE_ENV` is set by Next.js; `next dev` allows its own tools in the content
security policy (`'unsafe-eval'`, a websocket, and inline styles). `make studio`
and `make studio-local` set `STUDIO_ORIGIN`'s port, 3000, and bind `next dev`
to 127.0.0.1. See [ADR 0020](../adr/0020-team-app-sign-in-and-session.md).

## Related

- [Add a configuration setting](../how-to/add-a-setting.md)
