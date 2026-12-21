# @taban/studio

The team app: where the Taban Digital team signs in, and later creates clients and
shapes their sites. A Next.js 16 app (App Router), rendered on the server.

## How it works

- **The browser talks only to the team app.** The Next.js server signs in
  with Supabase, keeps the session in `httpOnly` cookies, and calls the API
  through `@taban/services`. The browser never holds a token and never
  calls Supabase or the API.
- **Signing in** is a plain form posting to `/auth/sign-in`. There is no
  sign-up and no password reset: an admin creates accounts in Supabase.
- **Every protected page and route handler calls `requireMember()`** first,
  which asks the API who the token belongs to. The proxy (`src/proxy.ts`)
  turns away requests without a session and sets the security headers, but
  it is a convenience, not the gate.
- **Settings** are server-only and read in `src/settings.ts` alone; see
  `.env.example`. `make setup` copies it to `.env.local` in this folder.

## Running it

- `make studio-local` runs it against the test API and a fake Supabase Auth
  (`scripts/serve_test_api.py`), with fictional accounts it prints. It needs
  no `.env` value.
- `make studio` runs it against a real Supabase project, from the root `.env`
  and `.env.local`.

Both run `scripts/run-studio.ts`: every process listens on 127.0.0.1 only,
which it checks with `lsof` as it runs, and Ctrl-C stops everything.
`make check-studio-local` proves both.

To add a screen, follow the `studio-screen` skill.

## Tests

`make check-web` runs them. Most are unit tests; `src/server.test.ts` builds
the app and runs it against the real API and a fake Supabase Auth
(`scripts/serve_test_api.py`), over plain HTTP. It needs `uv` and the Python
environment, from `make setup`.

**Does not:** show anything to a signed-out visitor but the login page, talk
to any host but itself from the browser, or read the environment outside
`src/settings.ts`.
