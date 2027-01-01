---
type: reference
title: Commands
---

# Commands

Every `make` target. Python targets wrap `uv run`, so the workspace environment
is always used. Web targets run `$(PNPM)` from inside `web/`; `PNPM` defaults to
`corepack pnpm` and can be overridden (the hosted CI workflow passes `PNPM=pnpm`).

| Target | Runs |
| --- | --- |
| `make setup` | `uv sync --all-packages --all-groups`, `pnpm install --frozen-lockfile` in `web/`, the git hooks with `scripts/worktree.py hooks` (`pre-commit install --install-hooks`; in a git worktree, only what this branch's hooks need, since every worktree shares the main checkout's hooks and they must run from its environment), links agent skills, creates `.env`, `.env.owner` and `web/apps/studio/.env.local` from their examples when absent, filling `DATABASE_PASSWORD` and `DATABASE_OWNER_PASSWORD` with random values, and `BUILD_DIR` with `~/.cache/taban-studio/builds/<checkout folder>` (`scripts/worktree.py build-dir`) |
| `make sync` | `uv sync --all-packages --all-groups`, then `pnpm install --frozen-lockfile` in `web/` |
| `make check` | `check-locks`, `check-python`, `check-web`, `check-contracts`, then `docs-build`; stops at the first that fails. [Queues](#heavy-checks-run-one-at-a-time) |
| `make signoff` | [Queues](#heavy-checks-run-one-at-a-time), then `scripts/signoff.py`: refuses unless `gh` is installed and signed in, the working tree is clean and `HEAD` is on `origin`; then runs `make check` and, if it passes, posts the commit status `local/make-check` = `success` ("make check passed locally") for `HEAD` with `gh api`. Posts nothing, and says why, if the working tree is no longer clean or `HEAD` has moved when `make check` ends |
| `make check-locks` | `uv lock --check`, with `UV_FROZEN` unset, then `pnpm install --frozen-lockfile --lockfile-only` in `web/`: fails if `uv.lock` or `web/pnpm-lock.yaml` doesn't match the manifests. Writes no lockfile and installs nothing. For an up-to-date lockfile uv needs no network; pnpm asks the npm registry about each new version of the file once, for its supply-chain policies, and remembers the answer |
| `make gh-setup` | `scripts/gh_setup.py`: creates the issue workflow's labels and the milestones for Phases 2 to 6 on GitHub, and puts back one of these labels whose colour or description changed. Leaves every other label and milestone alone, and never deletes. Safe to run again |
| `make worktree ISSUE=<n> [TYPE=fix]` | `scripts/worktree.py add`: refuses unless the issue is open, `ready` and not `blocked`; creates `../taban-studio-<n>` beside the main checkout, on `<type>/<n>-short-name` from the latest `origin/main` (the type comes from the issue's title, else `feat`), or on the branch the issue already has; runs `make setup` there; gives its `.env` and `.env.local` ports of their own, `20000 + 10 × n` (the last three digits of `n`) for the team app and the next two for the API and the database; prints the folder. Safe to run again. See [Work an issue](../how-to/work-an-issue.md) |
| `make worktree-remove ISSUE=<n>` | `scripts/worktree.py remove --apply`: deletes that folder, and all that git ignores in it (`.env`, `.local/postgres/`), and its builds, `~/.cache/taban-studio/builds/taban-studio-<n>`. Refuses unless the branch's pull request is merged, nothing is uncommitted, every commit was merged and the git hooks don't run from it. The local branch stays |
| `make check-python` | `lint`, `format-check`, `types`, `imports`, `test` |
| `make check-web` | In `web/`: `typecheck` (`tsc --noEmit`) in every workspace package and the root, `pnpm run lint` (ESLint), `pnpm run format:check` (Prettier), `pnpm run test` (Vitest). Some tests call Python through `uv run`: the builder's site file validation, and `@taban/api-client`'s end-to-end test, which starts the API with `scripts/serve_test_api.py` |
| `make lint` | `ruff check .` |
| `make format` | `ruff format .`, `ruff check --fix .`, then `prettier --write .` in `web/` |
| `make format-check` | `ruff format --check .` |
| `make types` | `mypy` over `src`, `tests`, and any packages/scripts present |
| `make imports` | `lint-imports` — the import-linter contracts in the root `pyproject.toml` |
| `make contracts` | `scripts/export_contracts.py` writes `contracts/site-file.schema.json`, `docs/reference/site-file.md`, `contracts/themes.json`, `contracts/theme-tokens.schema.json`, `contracts/theme-override-cases.json`, `contracts/palettes.json`, `docs/reference/themes.md` and `contracts/openapi.json` (the API's spec, from an app built with default settings); then `generate` in `@taban/site-types` writes `web/packages/site-types/src/generated/`, and `generate` in `@taban/api-client` writes `web/packages/api-client/src/generated/`. `CONTRACTS_OUT=<dir>` writes them under another folder |
| `make check-contracts` | Runs `contracts` into a temporary folder (removed afterwards) and fails, naming each stale file, if any generated file differs from the checked-in one |
| `make theme-preview` | `preview` in `@taban/sections` writes `.preview/themes.html` (gitignored): every theme's swatches with contrast ratios, type scale, spacing, a button and a card |
| `make sections-preview` | `sections-preview` in `@taban/sections` writes `.preview/sections.html` (gitignored): every page of both valid samples in every theme, in preview mode, in frames 375px and 1280px wide |
| `make build-site SITE=… MEDIA=… OUT=…` | `build` in `@taban/builder`: validates the site file with `scripts/validate_site_file.py`, then writes a static site folder. Optional `BASE_URL=` (needed unless `PREVIEW=1`), `PREVIEW=1`, `STAND_INS=1` (with `PREVIEW=1`), `YEAR=`, `CLEAN=1`, `REPORT=`. See [Build a static site](../how-to/build-a-site.md) |
| `make build-fixtures` | Runs `build-site` in publish mode for every `fixtures/sites/<slug>/`, into `build/fixtures/<slug>/` (gitignored), with `https://<slug>.example` as the base URL. See [Fixture sites](fixtures.md) |
| `make catalog` | `catalog` in `@taban/builder` validates the fixtures, prepares their media and writes the section catalog to `build/catalog/` (gitignored), replacing what was there. See [View the section catalog](../how-to/view-the-section-catalog.md) |
| `make check-reflow` | [Queues](#heavy-checks-run-one-at-a-time), then runs `build-fixtures` and `catalog`, then `check-reflow` in `@taban/builder`: serves each built fixture and the catalog, opens every page in headless Chrome at 320, 375, 414, 768 and 1024px, prints each page's scroll width and the lines its main heading takes, checks at phone widths that the footer's last line is clear of the action bar and every price is on screen, checks at every width that no opening period wraps or leaves its box, checks that no page asks another host for anything before a tap and that each booking frame loads its calendar only when its button is tapped, scrolls every page with motion through at 375 and 1280px (and again with reduced motion, and without scroll-timeline support), checks the hero video's pause and play button by keyboard, and fails if any page is wider than the screen. Pages run in up to six headless browsers side by side (`--workers`), each site served once. Then `check-browser` in `@taban/sections`, at 320 and 375px in every theme: a preview link's banner fits, no word in a service tile is cut or leaves its tile, and (up to 767px) no word of a team member's name or role is cut or leaves its card, with every card and photo the same size; and at 768 and 1280px the hours section has no empty column. Needs Chrome on the machine; not part of `make check` |
| `make studio` | `studio` in `@taban/studio` (`scripts/run-studio.ts`): starts the development database (`scripts/local_postgres.py serve`, as `make db` does) and waits until it is migrated, then the API (`uv run taban-studio`, with `API_HOST=127.0.0.1` whatever the root `.env` says) and `next dev` on 127.0.0.1, on the port in `STUDIO_ORIGIN` (3000 if it names none), for work against a real Supabase project. Reads the root `.env` and `web/apps/studio/.env.local`. Once the team app answers, and every five seconds after, checks with `lsof` that every socket of every process it started listens on 127.0.0.1 only, and stops everything if one doesn't. Every port it started, the database's included, must show in `lsof`'s answer, or everything stops: the check fails closed. Refuses to start if something already answers on that port. Ctrl-C stops all three; the database keeps its data. See [Sign in to the team app locally](../tutorials/sign-in-locally.md) |
| `make studio-local` | `studio-local` in `@taban/studio`: the same, but with `scripts/serve_test_api.py` (the test API, a fake Supabase Auth and a throwaway PostgreSQL with the fictional member and admin on the team, on free ports) in place of the database and the API, and the team app given every setting itself. Needs no `.env` value and uses none: the test API reads no settings file or variable, and a setting given to `next dev` beats `web/apps/studio/.env.local`, which Next.js still loads if it exists. Uses port 3000, or a free one if something already answers there. Prints the address, and the fictional member's and admin's email and password. Ctrl-C stops everything. See [Sign in to the team app locally](../tutorials/sign-in-locally.md) |
| `make check-studio-local` | [Queues](#heavy-checks-run-one-at-a-time), then `check-local` in `@taban/studio`: starts `studio-local` on a free port and checks that the team app, the test API, the fake and the database are listening; that every socket is on 127.0.0.1, before and after serving pages; that the fictional admin can sign in over HTTP; that nothing answers on any of the computer's network addresses; and that SIGINT to every process, as Ctrl-C sends it, stops them all and closes every port. Not part of `make check` |
| `make check-studio-browser` | [Queues](#heavy-checks-run-one-at-a-time), then `check-browser` in `@taban/studio`: builds the team app, starts `scripts/serve_test_api.py` (the API and a fake Supabase Auth) and `next start`, then drives headless Chrome: a signed-out visit lands on login, a wrong password is announced, keyboard-only sign-in reaches home, axe (contrast included) on login and home, the site preview with every fixture site (each width with JavaScript on and off, every page reachable, every link clicked inside the frame leaving for no other host and only page links moving the page, live updates from the API and another tab, and script run inside the frame reaching none of the app's cookies, storage, pages or API), no sideways scroll from 320 to 1280px, back after sign-out shows nothing protected, a revoked session ends at login, every request goes to the app itself, no CSP violation. Needs Chrome; not part of `make check` |
| `make stack-check` | [Queues](#heavy-checks-run-one-at-a-time), then `scripts/check_stack.py`: runs the home server's stack on this computer, twice, as the Compose projects `taban-studio-check-running` and `taban-studio-check-backups` (`--part` runs one of them), with throwaway secrets in `.local/stack/` and fictional data. The computer has no tailnet, so the real `tailscale` container runs with no auth key and no way out of the stack, and a front door made only for the check (`front-door`, nginx) passes a free port on `127.0.0.1` to the team app, in place of Tailscale Serve; the team app is told it is `https://taban.check.invalid`. Checks that every service becomes healthy; that no service publishes a port, and that the server's commands refuse a stack that does; that the team app is on internal networks only; that the tailnet machine runs as its own user and keeps its state in its folder; that a write from another app's page is refused; a sign-in through the team app and the real Supabase Auth; the token keys and the auth gateway; the round trip through the API; that the API refuses to start as the owner role or a superuser; a clean stop and a start in the wrong order; that a backup restores into a new stack and into the same one, and that one which can't be restored is never kept; and that no secret is in a log. Needs Docker. Not part of `make check`. Removes everything it made but the images |
| `make stack-digests [CHECK=1]` | `scripts/update_digests.py`: looks up the newest build of each third-party image tag in `deploy/`, and writes its digest there. Changes no tag. With `CHECK=1`, writes nothing and fails if one is out of date. Run `make stack-check` afterwards |
| `make stack-restore-from-s3` | `scripts/restore_from_s3.py`: asks for the four values in the password manager, restores the newest backup from the bucket into the Compose project `taban-studio-from-s3` with new secrets, signs in with the account you give, and lists the clients. Publishes no port. Deletes the copy and the keys at the end, also when it fails. Needs Docker. Run by Aziz: the copy is real client data |
| `make db` | `scripts/local_postgres.py serve`: runs PostgreSQL 17 on `127.0.0.1:DATABASE_PORT`, with no Unix socket, with its data in `.local/postgres/` (gitignored). On first run creates the data folder (initdb's superuser has a random password, kept in `.local/postgres/superuser-password`), then on every run creates or updates the owner and app roles from `.env.owner` and `.env`, creates the database, and migrates. Refuses without `DATABASE_PASSWORD` and `DATABASE_OWNER_PASSWORD`. Ctrl-C, SIGTERM or closing its stdin stops it. Needs PostgreSQL 17 installed; see [Database](database.md#postgresql-17) |
| `make db-migrate` | `taban-studio-admin migrate`: runs every migration not yet applied, as the owner role from `.env.owner` |
| `make db-revision MESSAGE=…` | `scripts/local_postgres.py revision`: starts a throwaway server, migrates it to head, and writes the next migration, numbered after the head (`0002_…`), from the difference between `schema.py` and the database. Review it, and add by hand what autogenerate can't see. See the `database-change` skill |
| `make team-add USER_ID=… EMAIL=… [ROLE=admin]` | `taban-studio-admin team add`: puts someone on the team, as the app role, or changes their email or role. `ROLE` defaults to `member`. Recorded in the activity log with no actor |
| `make team-remove USER_ID=…` | `taban-studio-admin team remove`: takes someone off the team. Their next request is refused |
| `make team-list` | `taban-studio-admin team list`: prints everyone on the team: user id, role, email |
| `make fixtures-media` | `scripts/generate_fixture_media.py` regenerates every fixture's media with `ffmpeg`, which must already be installed. The files are committed |
| `make test` | `pytest --cov --cov-report=term-missing`. The database tests start their own throwaway PostgreSQL 17 (see [Database](database.md#postgresql-17)) |
| `make test-ci` | `pytest` with terminal and XML coverage reports |
| `make test-unit` | `pytest -m unit -q` |
| `make cov` | `pytest --cov --cov-report=html` |
| `make docs [DOCS_PORT=8001]` | `mkdocs serve` on 127.0.0.1, on port 8000 unless `DOCS_PORT` says otherwise |
| `make docs-build` | `mkdocs build --strict`, into `site/` (gitignored). Fails on a link to a page that doesn't exist, and on a missing page in `nav:`. Doesn't fail on a page left out of `nav:`, or on a link to a missing heading |
| `make sync-skills` | Symlinks `.agents/skills/` into `.claude/skills/` |
| `make check-name NAME=<name>` | Checks a package name against PyPI and the stdlib. Succeeds only if it is free and clashes with nothing; otherwise prints why |
| `make clean` | Removes caches and build artifacts |

`make check` is the gate: the push hook runs it, and so does `make signoff`.
While the repository is public, `ci.yml` runs the same checks on GitHub, on the
owner's pull requests and on `main`, for comparison only
([ADR 0032](../adr/0032-hosted-ci-beside-the-local-gate.md)).

`tests/unit/test_gate_parity.py` fails if `make check` and `ci.yml` don't run the
same checks, or use different Python versions. It also fails if:

- a workflow can start in a way not agreed, or a job lacks the guard that keeps
  out forks and other people;
- a job has more than read access, no time limit, a larger runner, a secret, or an
  action not pinned to a commit;
- a job runs a check that needs the web side without installing it first;
- a job can be skipped for a file off the skip list, or the final `ci` job passes
  without every needed job.

## On the home server

Run as root, with `sudo`, from the checkout on the server. They call
`deploy/stack.py`, which needs only the system's own Python and Docker. Its
settings are in `/etc/taban-studio/server.env` (copied from
`.env.server.example`) and `backup.env` (from `.env.backup.example`), and its
secrets under `/etc/taban-studio/secrets/`. Commands that change something
run one at a time. The steps are in
[Run Taban Studio on the home server](../how-to/run-on-the-home-server.md).

| Target | Does |
| --- | --- |
| `make server-secrets` | Creates every missing secret, each readable only by the container that uses it. Prints file names, never a value. Safe to run again. Refuses to replace a lost password while the database that uses it exists. If there is no Tailscale auth key, asks for one, without showing it |
| `make server-tailnet-key` | Asks for a Tailscale auth key, without showing it, and saves it for the `tailscale` container only, replacing the one there was. Refuses anything that isn't an auth key (`tskey-auth-…`). Needed only when the team app's machine joins the tailnet: on a new server, or once its state is gone |
| `make server-migrate` | Starts the database, and runs every migration not yet applied, as the owner role |
| `make server-up` | Builds the images from the checkout and starts everything, waiting until every service is healthy. Refuses, before changing anything, if a service would publish a port on the server, or if there is no Tailscale auth key |
| `make server-user-add EMAIL=… [ROLE=admin]` | Creates an account in Supabase Auth, asking for its password, and puts it on the team. An account that exists keeps its password |
| `make server-user-password EMAIL=…` | Gives an account a new password, asking for it, and ends all its sessions. A token already handed out lasts up to an hour |
| `make server-status` | Shows each service, the team app's machine on the tailnet, and the last backup's age. Fails unless all services are healthy; the machine is signed in under the name in `STUDIO_ORIGIN`; its Tailscale Serve passes `/` to `http://studio.taban.internal:3000` alone, on 443 only, with Funnel off; and, once backups are set up, the last is under 26 hours old |
| `make server-down` | Stops everything. The data stays |
| `make server-backup-init` | Creates the backup repository. Safe to run again |
| `make server-backup` | Takes a backup, and tells healthchecks.io how it went. The nightly timer runs the same. Keeps nothing that can't be restored |
| `make server-backup-check` | Thins out old backups (14 daily, 8 weekly, 12 monthly stay), checks the repository, and reads back 5% of its data. The weekly timer runs the same |
| `make server-backups` | Lists the backups, oldest first |
| `make server-restore [SNAPSHOT=…] [WITHOUT_BACKUP=1]` | Replaces the database and the uploaded files with a backup, the newest by default. Asks first, and backs up what is there, unless `WITHOUT_BACKUP=1`. Gives the database this server's passwords, migrates, and starts everything. Refuses a backup of another PostgreSQL major version, and a stack that would publish a port. The team app's machine on the tailnet is not in the backup, and stays as it is |
| `make server-restore-test` | Takes a backup, restores it into the Compose project `taban-studio-restore` with secrets of its own, signs in there, compares every client, site and version with the real ones, and deletes the copy |
| `make server-update REF=…` | Backs up, checks out a tag, branch or commit, and starts it: missing secrets, images, migrations, services, and the timers if installed. Refuses if the checkout has changes of its own, and if the current or the new version would publish a port |
| `make server-rollback` | Checks out the version before the last update, and starts it. The data stays. If the update migrated the database, says which backup to restore |
| `make server-timers` | Installs and starts the systemd timers: a backup at 03:30 every night, a check at 05:00 on Sundays. Needs the checkout in `/opt/taban-studio` |

## Git hooks

`make setup` installs both, from `.pre-commit-config.yaml`.

| Hook | Runs |
| --- | --- |
| commit | On staged files only: large files, merge conflicts, TOML and YAML syntax, end of file, trailing whitespace, line endings, private keys; `ruff check --fix` and `ruff format`; `uv lock` check; `gitleaks` on the staged changes; Prettier `--write` on staged files under `web/` (outside `web/mockups/`), with the repo's pinned Prettier |
| push | `make check`, on the working tree, on every push, once no other heavy check is running |

`web/mockups/` is outside the pnpm workspace and is excluded from every web
check.

## Heavy checks run one at a time

`make check`, `make signoff`, `make check-reflow`, `make check-studio-local`,
`make check-studio-browser` and `make stack-check` run through `scripts/heavy_check.py`, which takes one
lock for the whole computer: `~/.cache/taban-studio/heavy-check.lock`, shared by
every worktree and every clone. While another heavy check has it, the command
prints which one, and in which worktree, then again each minute, and starts when
it ends. The push hook runs `make check`, so it waits too; its lines show only
in a terminal.

It is an operating system lock on the file (`flock`), so a holder that is killed
frees it. The check it left running is stopped first, within about ten seconds.
The file itself stays, and names the last check that started. `make signoff`
holds the lock for the `make check` it runs. Parts of the gate run alone, such as
`make test` or `make check-web`, don't queue, and neither does CI.

## Test markers

| Marker | Selects |
| --- | --- |
| `unit` | Pure logic; no network, database, or filesystem |
| `integration` | Touches a real dependency, such as the throwaway PostgreSQL every database test gets |
| `slow` | Takes over a second |

```bash
uv run pytest -m unit
uv run pytest -m "not slow"
```
