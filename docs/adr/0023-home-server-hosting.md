# 0023. Hosting: one Compose project on the home server, reached only through Tailscale

- Status: Accepted; the team app's published port, Tailscale Serve on the
  server, and accepted risks 1 and 5 superseded by
  [ADR 0024](0024-own-tailnet-machine.md)
- Date: 2026-12-29
- Supersedes: in [ADR 0018](0018-api-authentication.md), "The URL must be the
  bare project URL, over https unless it is loopback"; in
  [ADR 0022](0022-data-model-and-database.md), TLS to the database and
  `DATABASE_HOST` being loopback only, both left there for this task

## Context

Until task 2.3b Taban Studio ran only on a developer's Mac, with made-up
accounts. Before real client data goes in it needs a home that stays on, is
backed up, and can be reached by the team from anywhere and by nobody else.

What was fixed beforehand:

- It runs on Aziz's own server, a desktop install of Ubuntu that another
  project shares. Nothing here may change, stop or depend on that project.
- It is reached only through Tailscale. Only the team app is exposed, because
  the browser talks to nothing else (ADR 0020).
- Supabase is self-hosted, as the smallest set that works: PostgreSQL and
  Supabase Auth (GoTrue).
- Aziz runs every step on the server. No agent connects to it, and this
  repository holds no address, tailnet name or secret.

## Decision

**One Docker Compose project, `deploy/compose.yaml`, run by `deploy/stack.py`**
through `make server-…` with `sudo`. Five services stay up: `db`
(`supabase/postgres` 17), `auth` (GoTrue), `auth-gateway` (nginx), `api` and
`studio`. `stack.py` needs only the system's Python and Docker, so nothing else
is installed on the host. Images from others are pinned by digest; our two are
built on the server from its checkout, so they fit its processor. No container
in the running stack is root, has a capability, can write to its own image, or
goes without a memory, processor and process limit. None sees the Docker
socket.

**Each conversation has its own network.** The database, the API and GoTrue
publish no port, and their networks are `internal`. The team app publishes one,
on `127.0.0.1`, where Tailscale Serve adds HTTPS. Nothing is published on other
addresses, because Docker's published ports bypass `ufw`.

**Between containers there is no TLS.** That traffic never leaves the host's
kernel, and whoever can read it there is root, who has the secrets anyway. In
its place, settings accept plain http and an unencrypted database connection
only to loopback or, in `production`, to a name under `.internal`: a domain
reserved for private use, so a missing container can never resolve to a
stranger's server. `pg_hba.conf` lets each role in from other containers to its
own database only, and lets no superuser in from any.

**Supabase Auth signs with an ES256 key made on the server.** The API still
accepts only asymmetric keys, read from the published key set, and still
refuses HS256. GoTrue's admin routes need a token too: `make server-user-add`
signs one that lasts 60 seconds with a separate shared key, which GoTrue holds
as verify-only. The gateway passes five routes and refuses the rest, `/admin`
and sign-up among them. Three things about these images are not obvious, and
must not be undone:

- `GOTRUE_JWT_VALID_METHODS` stays unset, so no setting widens what is accepted;
- without `GOTRUE_RATE_LIMIT_HEADER`, GoTrue limits nothing per address;
- the database image logs every `CREATE ROLE` with its password, so
  `log_statement` is `none`.

**Secrets are files, made once by `stack.py`,** each readable only by the user
its container runs as, and never shown by `docker inspect`. They can be made
again, so they are not backed up. Only four values can't be: the backups'
address, password and storage key pair. Those are in the password manager
before the first backup.

**A backup is one restic snapshot of a physical copy of the whole database
cluster,** the database image's own key and the uploaded files, encrypted before
it leaves for an S3 bucket. `pg_basebackup` writes the copy to a staging volume
with the write-ahead log beside it, and `pg_verifybackup` checks it before
restic sees it. A snapshot restic calls incomplete is removed. So a snapshot
that exists can be restored. Backups run nightly from a systemd timer; a weekly
one thins them out and reads part of the data back.

**A failed backup is loud.** healthchecks.io is told of each success and failure,
and emails when it hears of no success for 26 hours, which also covers a server
that is off. It is sent nothing about the backup. `make server-status` fails when
the last backup is too old.

**Restores are rehearsed.** `make server-restore-test` restores into a second
project and compares it with the first through the API, signed in as a real
account. `make stack-restore-from-s3` does it on another computer from the
password manager alone. A restore onto the live stack backs up what it replaces
first, unless told not to.

**The checkout is the version.** `make server-update` backs up, checks out the
new commit in `/opt/taban-studio`, and hands over to that commit's `stack.py`.
`make server-rollback` returns to the commit before. Migrations still only go
forward, so going back over one also means restoring the backup the update took.

## Accepted risks

1. **`127.0.0.1:3100` is open to every user and process on the server,** the
   other project's included, over plain http. The team app's sign-in still
   applies.
2. **The key that writes backups can delete them.** restic needs that to thin
   them out. The key can't touch old versions, the bucket's versioning or its
   lifecycle, so a deleted backup can be brought back for 30 days. Those 30 days
   are the time there is to notice.
3. **Processes on the host can reach the internal networks.** `internal` keeps
   containers from getting out, not the host from getting in. The database's
   passwords and the API's token check still apply.
4. **A physical backup restores only into the same major version of
   PostgreSQL.** Every snapshot is tagged with it, and a restore into another is
   refused. A future major upgrade needs a task of its own.
5. **The team app's container can reach the internet and the home network.**
   Docker publishes a port only from a network that isn't `internal`, so `studio`
   is on one, `edge`. If that container were taken over, it could call out from
   there. Nothing it needs goes there today.

## Alternatives considered

- **A hosted Supabase project and a cloud host.** The simplest to run, but client
  data would sit with two more companies, and the decision was to host it.
- **The whole Supabase stack.** Its gateway, dashboard, data API, realtime,
  storage and log services do nothing we use. Its log collector mounts the Docker
  socket, which is root on the host.
- **Kong, Supabase's own gateway, in place of nginx.** It passes more than five
  routes by default, and is far larger to configure and patch.
- **TLS to the database.** A certificate authority and its rotation to look
  after, against someone who would already be root.
- **Bare container names, such as `db`.** With the container stopped, a search
  domain could answer for it.
- **GoTrue's own `createuser` command.** It takes the password as an argument,
  which any user on the host can read.
- **`pg_dump`.** A dump of our database alone loses every account, and dumping
  everything means a second way to restore that must also be kept working. It
  would, however, cross major versions: see risk 4.
- **Piping `pg_basebackup` straight into restic,** with no staging copy. When the
  first command fails, the second has already saved a cut-short snapshot, and
  nothing can be verified before it is stored. The staging copy costs the
  database's size in disk space while a backup runs.
- **Backing up the secrets too,** in a second repository. One more password to
  keep, to save everyone signing in again after a disaster.
- **Reaching the server over the internet,** with a reverse proxy or Tailscale
  Funnel. Nobody outside the team needs it.
- **Building the images elsewhere and pulling them.** It needs a registry and a
  key to it on the server, for a stack that has one server.

## Consequences

- Only people on the tailnet can open the team app, and the tailnet's policy is
  now part of the tool's security. While its allow-all rule stays, every device
  on it can reach the server.
- Switching on HTTPS names puts the server's and the tailnet's names in public
  certificate logs.
- The server is one machine at home. When it, its power or its connection is
  down, so is Taban Studio. Backups are nightly, so a dead disk costs up to a
  day's work.
- Data on the server's own disk is as safe as that disk: the stack doesn't
  encrypt it.
- An update stops the tool while images are swapped. That is fine for a team of a
  few.
- The images' digests and Next.js don't update themselves: `make stack-digests`
  and Dependabot alerts are a monthly habit and a prompt one.
- After a restore onto a new server, everyone signs in again.
- `make stack-check` needs Docker and takes minutes, so it is not in
  `make check`. Every change under `deploy/` needs it run by hand.
- Nothing sends email yet. An admin resets passwords, with
  `make server-user-password`.
