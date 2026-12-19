# @solise/studio

The team app: where the Solise team signs in, and later creates clients and
shapes their sites. A Next.js 16 app (App Router), rendered on the server.

## How it works

- **The browser talks only to the team app.** The Next.js server signs in
  with Supabase, keeps the session in `httpOnly` cookies, and calls the API
  through `@solise/services`. The browser never holds a token and never
  calls Supabase or the API.
- **Signing in** is a plain form posting to `/auth/sign-in`. There is no
  sign-up and no password reset: an admin creates accounts in Supabase.
- **Every protected page and route handler calls `requireMember()`** first,
  which asks the API who the token belongs to. The proxy (`src/proxy.ts`)
  turns away requests without a session and sets the security headers, but
  it is a convenience, not the gate.
- **Settings** are server-only and read in `src/settings.ts` alone; see
  `.env.example`. Copy it to `.env.local` in this folder for local work.

To add a screen, follow the `studio-screen` skill.

## Tests

`make check-web` runs them. Most are unit tests; `src/server.test.ts` builds
the app and runs it against the real API and a fake Supabase Auth
(`scripts/serve_test_api.py`), over plain HTTP. It needs `uv` and the Python
environment, from `make setup`.

**Does not:** show anything to a signed-out visitor but the login page, talk
to any host but itself from the browser, or read the environment outside
`src/settings.ts`.
