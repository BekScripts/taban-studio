---
name: server-stack
description: Change how Taban Studio runs on the home server, in deploy/ — a container, image, network, volume, secret or server setting, the backups and restores, the update and rollback, the team app's machine on the tailnet, or a make server-… command. Covers the rules every container keeps, where each kind of change goes, the traps in the Supabase and Tailscale images, and proving a change with make stack-check. Use whenever the task mentions deploy/, Docker, Compose, the home server, Tailscale, Tailscale Serve, GoTrue, restic, a backup, a restore, stack.py, or an image digest.
---

# The home server's stack

[ADR 0023](../../../docs/adr/0023-home-server-hosting.md) records why it is built
this way and which risks are accepted, and
[ADR 0024](../../../docs/adr/0024-own-tailnet-machine.md) why the team app is
reached through a machine of its own on the tailnet. The
[checklist](../../../docs/how-to/run-on-the-home-server.md) is what Aziz follows.

**Never connect to the server, and never run a `make server-…` command here.**
Aziz runs every step there. No server address, tailnet name or secret goes in
the repo.

## Where a change goes

| Change | Where |
| --- | --- |
| A container, network, volume or limit | `deploy/compose.yaml`, and the sets in `tests/unit/test_deploy_compose.py` |
| A file mounted into a container | `deploy/<service>/`, mounted `:ro`, and `MOUNTED` in `stack.py`, so changing it recreates the containers |
| A secret | `SECRET_FILES` in `stack.py`, `secrets:` in `compose.yaml` for the one container that reads it, and its name in `.env.server.example` |
| A setting that isn't secret | `.env.server.example`, `compose.yaml`, `docs/reference/configuration.md` |
| Something that must survive a dead disk | a volume in `restic` *and* `restore` in `compose.yaml`, and `REPLACED` in `backups.py` |
| A command | `_parser()` and `_run()` in `stack.py`, a `server-…` target in the `Makefile`, `docs/reference/commands.md` |
| An image's build | `make stack-digests`; a new version also means its tag, by hand, in `compose.yaml` |
| How the tailnet reaches the team app | `deploy/tailscale/serve.json`, and `serve_problems()` in `stack.py`, which `server-status` holds the running machine to |

`stack.py`, `backups.py`, `releases.py` and `common.py` run with the server's own
Python: standard library only. Anything that needs a package runs in the API's
image, in `deploy/tools/`.

## Rules every container keeps

- Not root, `cap_drop: [ALL]`, `read_only`, `no-new-privileges`, limits on
  memory, processors and processes. Only the two restic one-offs are root, with
  the few capabilities named in the test.
- No Docker socket, nothing privileged, no host network.
- Nothing publishes a port on the server: no `ports:` anywhere. The team app is
  reached through `tailscale` alone, and `server-up`, `server-update` and
  `server-restore` refuse a Compose config that publishes one.
- A network is `internal`, and joins only containers that talk to each other.
  The two that aren't are each one container's way out: `edge` for `tailscale`,
  `backup` for restic.
- An image is pinned by digest, or built here with `pull_policy: never`.
- A secret is a file for one container. Never an environment value in
  `compose.yaml`, an argument, a log line or a printed message.
- A long-running service has a health check, and stops cleanly within its
  `stop_grace_period`.

## Traps

- Never set `GOTRUE_JWT_VALID_METHODS`. GoTrue holds the admin key to verify
  only, and the API must go on refusing HS256.
- GoTrue applies no rate limit without `GOTRUE_RATE_LIMIT_HEADER`.
- Supabase's database image logs every `CREATE ROLE`, password included, unless
  `log_statement=none`.
- The image's set-up scripts run only on a new, empty volume. A role change for
  servers that exist needs `passwords.sql` or a migration too.
- `docker compose exec` and `run` need `--no-TTY` and a `stdin` when a timer
  runs them.
- A new major version of PostgreSQL can't read the old one's volume or backups.
  That is a task of its own: propose it.
- `update` runs the *old* version's `releases.py`, then hands over to the new
  version's `apply`. A change to that hand-over must work from both sides.
- The Tailscale image runs as root unless told otherwise. It works as its own
  uid with userspace networking, but then a new named volume would be root's, so
  its state is a folder `stack.py` makes (`Stack.state`).
- `TS_AUTHKEY` is `file:…`, a path the CLI reads, and `TS_AUTH_ONCE` keeps the key
  from being used again. Never put a key, route, exit node, SOCKS or HTTP proxy
  setting in `tailscale`'s environment: each would give something a way into the
  tailnet.
- Keep `TS_ACCEPT_DNS` false, so `.internal` names stay with Docker's DNS.
- Its health check passes only once the machine is signed in. `make stack-check`
  can't sign in, so its overlay replaces that check and keeps the container off
  every network that leaves the stack.

## Backups

No snapshot is kept unless it can be restored: the copy is verified before restic
sees it, and an incomplete snapshot is removed. Keep it that way, and fail loudly:
raise `StackError`, so the timer pings `/fail`. After any change here,
`make stack-check` must restore the result.

## Prove it

1. `uv run pytest --no-cov tests/unit/test_deploy_*.py tests/integration/test_deploy_*.py`
   while you work.
2. `make stack-check`, after any change under `deploy/`. It needs Docker, and
   queues behind any other heavy check: timeouts on a busy machine look like
   failures. It has no tailnet: a front door made only for the check
   (`front-door`) stands in for Tailscale Serve, so a change to what Serve does
   is proven only on the server, by the checklist and `server-status`. While you work, `uv run scripts/check_stack.py --part running` or
   `--part backups` runs half of it, and `--keep` leaves it up to look at.
3. `make check`.

A new rule gets a test in `test_deploy_compose.py` if a file can show it, and a
check in `scripts/check_stack.py` if only the running stack can. See each new
check fail once before you trust it.

## Checklist

- [ ] The rules above hold, or ADR 0023 is superseded in the open
- [ ] `test_deploy_compose.py` names the new container, network, volume or secret
- [ ] New data is in the backup, and the restore puts it back
- [ ] `make stack-check` passes, and the PR says so
- [ ] The checklist, `commands.md` and `configuration.md` match
- [ ] If Aziz must do something on the server, the PR says exactly what
