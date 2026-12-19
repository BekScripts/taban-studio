---
type: tutorial
title: Sign in to the team app locally
---

# Sign in to the team app locally

By the end of this lesson you will have the API and the team app running on
your machine, and you will be signed in to the team app with your own
Supabase account, seeing your email and role on its home page. It takes about
ten minutes. You need [a set-up machine](set-up-your-machine.md) first.

## 1. Check what you need

- **A Supabase project** that signs tokens with asymmetric keys (its JWT
  signing keys are not the legacy shared secret), with public sign-up turned
  off.
- **An account for you in that project.** An admin creates it in the Supabase
  dashboard, under Authentication, Users. Nobody can sign up from the team
  app.
- **Chrome or Firefox.** Safari refuses the team app's secure cookies on
  `http://localhost`, so signing in there fails.

From the Supabase dashboard, note three values. Keep them in the `.env` files
below and nowhere else: not in chat, not in a commit.

| Value | Where it is | Looks like |
| --- | --- | --- |
| Project URL | the project's settings | `https://<ref>.supabase.co` |
| Publishable key | the project's API keys | `sb_publishable_…` |
| Your user id | Authentication, Users, your user | a UUID |

## 2. Tell the API whose tokens to trust

Open `.env` at the root of the repository (`make setup` created it). Set:

```
SUPABASE_URL=https://<ref>.supabase.co
AUTH_ISSUER=https://<ref>.supabase.co/auth/v1
AUTH_AUDIENCE=authenticated
TEAM_MEMBERS={"<your user id>": "admin"}
```

Use the bare project URL, with nothing after `.supabase.co`. `TEAM_MEMBERS`
is the team until the data model arrives: only the user ids listed there can
use the API.

## 3. Tell the team app where Supabase and the API are

Open `web/apps/studio/.env.local` (`make setup` created it from
`web/apps/studio/.env.example`). Set:

```
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_…
SOLISE_API_URL=http://127.0.0.1:8000
STUDIO_ORIGIN=http://localhost:3000
```

Every value here stays on the team app's server; none is sent to the browser.

## 4. Start both

In a terminal at the root of the repository:

```bash
make studio
```

The API starts on port 8000 and the team app on port 3000. Leave the terminal
open; Ctrl-C stops both.

## 5. Sign in

Open exactly **http://localhost:3000** in Chrome or Firefox. It must match
`STUDIO_ORIGIN` exactly: `http://127.0.0.1:3000` is a different origin, and
the team app refuses its sign-in form.

You land on the login page. Enter your email and password and press Enter.
The home page shows your email and your role: Admin.

Press **Sign out** at the top right. You are back on the login page, and the
back button shows nothing from before.

## If it didn't work

| You see | Do |
| --- | --- |
| A plain page saying the request's origin doesn't match | Open exactly the address in `STUDIO_ORIGIN`. |
| "That email and password don't match an account." | Check the account in the Supabase dashboard. |
| "This account isn't on the Solise team" | Put your user id in `TEAM_MEMBERS` in the root `.env`, then restart `make studio`. |
| "We can't check your sign-in right now" | Check `SUPABASE_URL` in both files, and that you're online. |
| The team app stops at start-up, naming a setting | Fix that setting in `web/apps/studio/.env.local`. |
| Port 8000 is already in use | Set `API_PORT` in the root `.env` and the same port in `SOLISE_API_URL`. |

## Next

To add a screen to the team app, follow the `studio-screen` skill. ADR 0020
explains how sign-in and the session work, and their limits.
