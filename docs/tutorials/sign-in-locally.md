---
type: tutorial
title: Sign in to the team app locally
---

# Sign in to the team app locally

By the end of this lesson you will have the team app running on your computer,
and you will be signed in to it, seeing an email and a role on its home page.
It takes about two minutes. You need [a set-up machine](set-up-your-machine.md)
first, with PostgreSQL 17, and Chrome. You don't need a Supabase account or any `.env` value.

## Sign in without Supabase

### 1. Start it

In a terminal at the root of the repository:

```bash
make studio-local
```

It starts the team app, the API, a throwaway database and a fake Supabase
Auth with two fictional accounts, all on this computer only. After a few seconds it prints:

```
studio-local: the team app, the test API and a fake Supabase Auth are running,
on 127.0.0.1 only. Nothing here talks to Supabase.

  Open http://127.0.0.1:3000 in Chrome.

  Sign in with a fictional account. They exist only while this runs:
    member   e2e-member@taban.example   member-password-1
    admin    e2e-admin@taban.example    admin-password-1
```

Leave the terminal open. If something else already uses port 3000, it picks
another one and says so: use the address it prints.

### 2. Sign in

Open exactly **http://127.0.0.1:3000** in Chrome. You land on the login page.

Enter the admin's email and password, and press Enter. The home page shows
`e2e-admin@taban.example` and the role: Admin.

Press **Sign out** at the top right. You are back on the login page, and the
back button shows nothing from before. Sign in as the member, and the role
reads Member.

### 3. Stop it

Press Ctrl-C in the terminal. Everything stops, and the accounts, their
sessions and the database go with it. The next time you start it, a browser that was still
signed in lands on the login page, with a note that the session ended.

### If it didn't work

| You see | Do |
| --- | --- |
| A plain page saying the request's origin doesn't match | Open exactly the address it printed; `localhost` is a different address. |
| Signing in fails in Safari | Use Chrome. Safari refuses the team app's secure cookies over plain `http`. |
| `stopping: these listen beyond 127.0.0.1` | Don't work around it: something would be reachable from your network. Report the lines it printed. |

## Later: on the home server (task 2.3b)

These steps sign in with a real Supabase project instead of the fake. Task
2.3b uses them on the home server; until then, you don't need them.

### Check what you need

- **A Supabase project** that signs tokens with asymmetric keys (its JWT
  signing keys are not the legacy shared secret), with public sign-up turned
  off.
- **An account for you in that project.** An admin creates it in the Supabase
  dashboard, under Authentication, Users. Nobody can sign up from the team
  app.

From the Supabase dashboard, note three values. Keep them in the `.env` files
below and nowhere else: not in chat, not in a commit.

| Value | Where it is | Looks like |
| --- | --- | --- |
| Project URL | the project's settings | `https://<ref>.supabase.co` |
| Publishable key | the project's API keys | `sb_publishable_…` |
| Your user id | Authentication, Users, your user | a UUID |

### Tell the API whose tokens to trust

Open `.env` at the root of the repository (`make setup` created it). Set:

```
SUPABASE_URL=https://<ref>.supabase.co
AUTH_ISSUER=https://<ref>.supabase.co/auth/v1
AUTH_AUDIENCE=authenticated
```

Use the bare project URL, with nothing after `.supabase.co`.

### Give the API its database

The team lives in the database now. If your `.env` is older than task 2.3,
bring it up to date first; a new one from `make setup` already is:

1. Delete the `TEAM_MEMBERS` line from `.env`. While it is there, the API
   refuses to start and says so.
2. Copy the `DATABASE_` lines from `.env.example` into `.env`, and set
   `DATABASE_PASSWORD` to a long random value. This prints one:

   ```bash
   openssl rand -base64 24
   ```

3. Copy `.env.owner.example` to `.env.owner`, and set
   `DATABASE_OWNER_PASSWORD` to another random value, in the same way.

Then start the database:

```bash
make db
```

The first time, it creates the database in `.local/postgres/`. Leave it
running, and in a second terminal put yourself on the team, as an admin, with
your user id and the email you sign in with:

```bash
make team-add USER_ID=<your user id> EMAIL=<your email> ROLE=admin
```

It prints `<your user id> is on the team as admin.` Only the people on the
team can use the API. Go back to the first terminal and press Ctrl-C.

### Tell the team app where Supabase and the API are

Open `web/apps/studio/.env.local` (`make setup` created it from
`web/apps/studio/.env.example`). Set:

```
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_…
TABAN_API_URL=http://127.0.0.1:8000
STUDIO_ORIGIN=http://127.0.0.1:3000
```

Every value here stays on the team app's server; none is sent to the browser.

### Start both and sign in

In a terminal at the root of the repository:

```bash
make studio
```

It starts the database first, then the API on port 8000 and the team app on
port 3000, all on this computer only. Leave the terminal open; Ctrl-C stops
all three, and the database keeps its data.

Open exactly the address in `STUDIO_ORIGIN` in Chrome. Enter your email and
password and press Enter. The home page shows your email and your role:
Admin.

### If it didn't work

| You see | Do |
| --- | --- |
| A plain page saying the request's origin doesn't match | Open exactly the address in `STUDIO_ORIGIN`. |
| "That email and password don't match an account." | Check the account in the Supabase dashboard. |
| "This account isn't on the Taban Digital team" | Run `make team-list` while `make studio` runs, in a second terminal. If you're not listed, `make team-add` yourself, as above. |
| `TEAM_MEMBERS is no longer read` | Delete `TEAM_MEMBERS` from `.env`, as above. |
| `set DATABASE_PASSWORD in .env` or `set DATABASE_OWNER_PASSWORD in .env.owner` | Give the database its passwords, as above. |
| `the database can't be reached` | Start `make db` (or `make studio`) first. |
| "We can't check your sign-in right now" | Check `SUPABASE_URL` in both files, and that you're online. |
| The team app stops at start-up, naming a setting | Fix that setting in `web/apps/studio/.env.local`. |
| `something already answers on 127.0.0.1:…` | Stop the other `make studio`, or give `STUDIO_ORIGIN` another port in `web/apps/studio/.env.local`. |
| Port 8000 is already in use | Set `API_PORT` in the root `.env` and the same port in `TABAN_API_URL`. |

## Next

To add a screen to the team app, follow the `studio-screen` skill. ADR 0020
explains how sign-in and the session work, and their limits.
