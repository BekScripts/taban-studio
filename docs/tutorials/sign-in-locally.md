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

Leave the terminal open.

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
| `something already answers on 127.0.0.1:3000` | Stop the other `make studio` or `make studio-local`, or whatever else uses port 3000. |
| A plain page saying the request's origin doesn't match | Open exactly `http://127.0.0.1:3000`; `localhost` is a different address. |
| Signing in fails in Safari | Use Chrome. Safari refuses the team app's secure cookies over plain `http`. |
| `stopping: these listen beyond 127.0.0.1` | Don't work around it: something would be reachable from your network. Report the lines it printed. |

## With real accounts

Real accounts live on the home server, not on this computer. To set the server
up, follow [Run Taban Studio on the home server](../how-to/run-on-the-home-server.md).

## Next

To add a screen to the team app, follow the `studio-screen` skill. ADR 0020
explains how sign-in and the session work, and their limits.
