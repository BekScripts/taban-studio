---
type: reference
title: Configuration
---

# Configuration

Every value the application reads from the environment. Defined as typed fields
on `Settings` in `src/taban_studio/config.py`; nothing else in the codebase reads the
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
| `SUPABASE_URL` | URL, or empty | empty | The Supabase project URL. Sign-in tokens are checked against the keys published at `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`. Must use `https`, with two exceptions: plain http on a loopback address in the `local` and `test` environments, where the fake Supabase Auth runs; and plain http to a name under `.internal` in `production`, on the home server's private network. |
| `AUTH_ISSUER` | str | empty | The `iss` every sign-in token must carry, such as `https://<ref>.supabase.co/auth/v1`. |
| `AUTH_AUDIENCE` | str | empty | The `aud` every sign-in token must carry: `authenticated` for Supabase users. |
| `DATABASE_HOST` | str | `127.0.0.1` | The PostgreSQL server. A loopback address (`127.0.0.1`, `localhost`, `::1`), or in `production` only, a name under `.internal`, such as `db.taban.internal`, on the home server's private network. Anything else is refused: the connection has no TLS, so it may not cross a real network. |
| `DATABASE_PORT` | int, 1–65535 | `5432` | The PostgreSQL server's port. `.env.example` sets `54317`, where `make db` runs the local server. |
| `DATABASE_NAME` | lowercase SQL name | `taban_studio` | The database. |
| `DATABASE_USER` | lowercase SQL name | `taban_app` | The app role the API connects as. It may read and add rows and update the mutable tables, and never delete; the API refuses to start as anything more powerful (see [Database](database.md#roles)). |
| `DATABASE_PASSWORD` | secret | empty | The app role's password. Empty: every route but `/health` answers 503 `database.unavailable`. Never logged or shown in an error. |
| `BUILD_DIR` | absolute path, or empty | empty | Where builds run (`work/<build id>/`, removed after each build) and their outputs are kept (`outputs/<build id>/`). Must be outside the repository. Empty: the build routes answer 503 `build.unavailable`. `make setup` sets `~/.cache/taban-studio/builds/<checkout folder>` in a new `.env`. |
| `BUILD_TIMEOUT_SECONDS` | int, 10–3600 | `300` | How long one build may run. Then the builder and everything it started get SIGTERM, and SIGKILL 5 seconds later; the build fails, `timed_out`. |
| `BUILD_NODE_HEAP_MB` | int, 256–8192 | `1024` | The builder's largest JavaScript heap (`--max-old-space-size`). |
| `BUILD_LOCK_PATH` | path | `~/.cache/taban-studio/build.lock` | The file locked while a build runs, so builds run one at a time on the machine, whichever checkout's API runs them. |
| `BUILDER_DIR` | path | the repository's `web/apps/builder` | The static site builder, with `web/node_modules` installed (dev dependencies included). |
| `MEDIA_DIR` | path, or empty | empty | Until uploads (#34): the folder the site files' storage keys are read from. Empty: no media file exists, so a publish build whose pages use media is refused, and a preview draws stand-ins. |

A field without a default is required: the process fails at startup if the
variable is absent.

`SUPABASE_URL`, `AUTH_ISSUER` and `AUTH_AUDIENCE` are set together or not at
all. All three empty is a safe default: the API starts, and every route but
`/health` answers 503 `auth.unavailable`. Some set and some empty stops the
API at startup, naming the missing ones. None of these values is a secret:
tokens are checked against published public keys, so the API holds no shared
key.

Builds also need Node and `uv` on the API's `PATH`: the builder is a Node
program whose first step runs Python through `uv`. Without them the build
routes answer 503 `build.unavailable`.

**One API process per database.** The build queue lives in the API process,
and at startup the API records every build still unfinished as `interrupted`,
since only a stopped process can have left one. A second process on the same
database would mark the first one's builds as interrupted. `uv run
taban-studio` runs one process; never run the API with several workers. See
[ADR 0027](../adr/0027-builds-run-in-the-api-process.md).

At startup, with a database configured, the API also checks it: the schema
must be at the newest migration, and `DATABASE_USER` must be the limited app
role. Either failure stops the API with a message that names the role, never
its password.

### Secret files

Where `/run/secrets` exists, as in a container, a file there named after a
setting in lowercase sets it: `database_password`, and for the migration
command `database_owner_password`. An environment variable or a `.env` line
wins over the file. The home server's stack passes every password this way, so
none appears in `docker inspect`.

### Retired

| Variable | Since | Instead |
| --- | --- | --- |
| `TEAM_MEMBERS` | task 2.3 | The team lives in the database: `make team-add`, `make team-remove`, `make team-list`. If `TEAM_MEMBERS` is still set, in the environment or in `.env`, the settings refuse to load. |

## The owner role

The owner role owns the `taban` schema and runs migrations. Its settings are
read by `OwnerSettings`, from the environment or from `.env.owner`, and only by
`make db`, `make db-migrate` and `make db-revision`: never by the API. A
`DATABASE_OWNER_*` line in `.env` stops the API at startup.

| Variable | Type | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_OWNER_USER` | lowercase SQL name | `taban_owner` | The owner role. |
| `DATABASE_OWNER_PASSWORD` | secret | required | Its password. |

`make setup` creates `.env` and `.env.owner` from their examples when absent,
filling `DATABASE_PASSWORD` and `DATABASE_OWNER_PASSWORD` with random values.

## The home server

`/etc/taban-studio/server.env` on the server, copied from
`.env.server.example`, holds the stack's settings that aren't secret.
`deploy/stack.py` reads it and passes it to Docker Compose; everything else the
containers are given is in `deploy/compose.yaml`.

| Variable | Type | Example | Description |
| --- | --- | --- | --- |
| `STUDIO_ORIGIN` | https origin | `https://taban.<tailnet>.ts.net` | Required. The team app's address as the browser sees it: `https://`, then `TAILSCALE_HOSTNAME` and the tailnet's name, with no port, path or slash. Anything else is refused. |
| `TAILSCALE_HOSTNAME` | DNS label | `taban` (default) | The name the team app's own machine asks for on the tailnet. Lower-case letters, digits and hyphens. |
| `HEALTHCHECK_URL` | https URL, or empty | empty | The healthchecks.io check that is told how each backup went. Empty: nobody is told. |

`STUDIO_PORT` is retired: nothing publishes a port on the server any more
([ADR 0024](../adr/0024-own-tailnet-machine.md)), and `stack.py` refuses a
`server.env` that still sets it.

`/etc/taban-studio/backup.env`, copied from `.env.backup.example`, holds the
keys to the backups. Only the two restic containers get it. Each line is
`NAME=value`, taken as it is, with no quotes.

| Variable | Type | Example | Description |
| --- | --- | --- | --- |
| `RESTIC_REPOSITORY` | restic address | `s3:s3.<region>.amazonaws.com/<bucket>` | Required. Where the backups are. |
| `RESTIC_PASSWORD` | secret | | Required. Encrypts them. Without it they can't be read. |
| `AWS_ACCESS_KEY_ID` | str | | Required for `s3:`. The IAM user limited to that bucket. |
| `AWS_SECRET_ACCESS_KEY` | secret | | Required for `s3:`. |

`stack.py` keeps three records of its own beside them: `lock` (one changing
command at a time), `last-backup.json` and `previous-version.json`.

The team app's machine on the tailnet keeps its state, which holds its private
key and its certificate, in `/var/lib/taban-studio/tailscale/`, readable only by
the `tailscale` container's user. It is not backed up. A stack whose settings
are elsewhere, such as `make stack-check`'s, keeps it in `state/` beside them.

## Behaviour

`Settings` is frozen after construction and `extra="forbid"` rejects unknown
keyword arguments and unknown names in `.env`. Undeclared environment variables
are ignored rather than rejected — a typo'd variable name is silently unused —
except the retired ones above.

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
| `SUPABASE_URL` | bare URL | `https://<ref>.supabase.co` | The Supabase project the team app signs in with. https, unless both it and `STUDIO_ORIGIN` are loopback addresses (plain http on loopback is the fake Supabase Auth), or in a production build it is a name under `.internal`, on the home server; no path, query, user name or password. |
| `SUPABASE_PUBLISHABLE_KEY` | str | `sb_publishable_…` | The project's publishable key, sent as `apikey` to Supabase Auth. |
| `TABAN_API_URL` | URL | `http://127.0.0.1:8000` | Where the team app's server calls the API. https unless loopback or, in a production build, a name under `.internal`. |
| `STUDIO_ORIGIN` | bare URL | `http://127.0.0.1:3000` | The team app's own origin, as the browser sees it. Posts from any other origin are refused, and redirects are built on it. https unless loopback. |

`NODE_ENV` is set by Next.js; `next dev` allows its own tools in the content
security policy (`'unsafe-eval'`, a websocket, and inline styles). `make studio`
runs `next dev` on `STUDIO_ORIGIN`'s port, 3000 if it names none;
`make studio-local` uses 3000, or a free port if that is taken, and sets
`STUDIO_ORIGIN` to match. Both bind to 127.0.0.1. See [ADR 0020](../adr/0020-team-app-sign-in-and-session.md).

## Related

- [Add a configuration setting](../how-to/add-a-setting.md)
