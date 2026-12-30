---
type: tutorial
title: Set up your machine
---

# Set up your machine

By the end of this lesson you will have the repository on your machine, every
check passing, the docs site open in your browser, and the API answering a
request. It takes about fifteen minutes. Follow the steps in order and type the
commands exactly as written.

## 1. Check your tools

You need six tools. Open a terminal and check each one.

| Tool | Check with | You need |
| --- | --- | --- |
| git and make | `git --version` and `make --version` | any recent version |
| uv | `uv --version` | 0.11 or later |
| Node.js | `node --version` | `v24`, any minor version |
| corepack | `corepack --version` | any version (it comes with Node 24) |
| GitHub CLI | `gh --version` | any recent version |
| PostgreSQL 17 | `ls /opt/homebrew/opt/postgresql@17/bin/postgres` (Mac) or `ls /usr/lib/postgresql/17/bin/postgres` (Linux) | version 17 |

You do not install Python yourself: uv reads `.python-version` and installs
the right Python (3.12 or newer) on its own. You do not install pnpm either:
corepack runs the exact version the repository pins.

If a check fails, install the missing tool:

- **git and make** on macOS: `xcode-select --install`.
- **uv**: `curl -LsSf https://astral.sh/uv/install.sh | sh`, then open a new
  terminal.
- **Node.js 24**: install it from [nodejs.org](https://nodejs.org/), choosing
  version 24. Node 25 and later no longer include corepack.
- **GitHub CLI** on macOS: `brew install gh`.
- **PostgreSQL 17** on macOS: `brew install postgresql@17`. Don't run
  `brew services start`: nothing here runs in the background, and the
  repository starts PostgreSQL itself whenever it needs it. On Debian or
  Ubuntu, first add `create_main_cluster = false` to
  `/etc/postgresql-common/createcluster.conf`, then install `postgresql-17`
  from the PostgreSQL apt repository. Another PostgreSQL on your machine
  doesn't matter: only version 17 is used.

If `corepack --version` still fails with Node 24 installed, see
[corepack is missing](#corepack-is-missing) below before you go on.

## 2. Get the code

The repository is private. Ask Aziz for access to
`BekScripts/taban-studio` on GitHub first, then clone it:

```bash
git clone https://github.com/BekScripts/taban-studio.git
cd taban-studio
```

Every command from here on runs in this `taban-studio` folder.

## 3. Install everything

```bash
make setup
```

This installs the Python packages and the web packages, installs the git
hooks, links the agent skills into `.claude/skills/`, and creates your `.env`
and `.env.owner` from their examples, each with a random database password. The first time, the hooks take up to a minute to install,
because pre-commit builds the secret scanner. It prints:

```
pre-commit installed at .git/hooks/pre-commit
pre-commit installed at .git/hooks/pre-push
```

and ends with:

```
Ready. Run 'make check' to verify.
```

## 4. Run every check

```bash
make check
```

This is the gate every change passes: Ruff, mypy, import-linter and pytest on
the Python side (the database tests start their own PostgreSQL 17 and delete
it afterwards), then ESLint, Prettier, the TypeScript type check and Vitest on
the web side, then a check that the generated contract files are up to date.
It takes under a minute. The last line it prints is:

```
contracts: up to date
```

If any step fails, `make` stops and prints `Error`. Check
[When something goes wrong](#when-something-goes-wrong).

## 5. Sign in to GitHub

The last step of every task posts a green check to the pull request from your
machine, with the GitHub CLI. Sign in once:

```bash
gh auth login
```

Choose **GitHub.com**, then **HTTPS**, and sign in with your browser. Then
check it worked:

```bash
gh auth status
```

It prints `Logged in to github.com account <your name>`.

## 6. Open the docs site

```bash
make docs
```

Open <http://127.0.0.1:8000> in your browser. You are reading this page there
now. When you have looked around, go back to the terminal and press `Ctrl+C`
to stop the docs server. It uses port 8000, which the API needs next.

## 7. Start the database and the API, and call it

```bash
make db
```

The first time, it creates the database in `.local/postgres/`, which takes a
few seconds. It prints a line that ends:

```
PostgreSQL 17 is serving taban_studio on 127.0.0.1:54317. Ctrl-C stops it.
```

Leave it running and open a second terminal in the same folder:

```bash
uv run taban-studio
```

The server logs that it is running on `http://127.0.0.1:8000`. Leave it
running, open a third terminal in the same folder, and call the health route:

```bash
curl http://127.0.0.1:8000/health
```

It answers:

```json
{"status":"ok"}
```

Press `Ctrl+C` in the second terminal to stop the API, then in the first to
stop the database. Its data stays in `.local/postgres/` for next time.

Your machine is set up.

## How work flows here

Now that the repository runs, this is how a change gets into it.

1. **Every task is a GitHub issue**, and the issue's text is the brief. The
   orchestrator plans the work and labels an issue `ready` when it can start;
   Aziz makes product decisions.
   [The roadmap](../reference/site-system-roadmap.md) holds the phases and the
   decisions.
2. **One worktree per issue.** `make worktree ISSUE=42` creates a second
   folder, `../taban-studio-42`, with everything installed, so several issues
   can be worked at once. [Work an issue](../how-to/work-an-issue.md) has every
   step.
3. **One branch per issue**, named `<type>/<issue>-short-name`, for example
   `feat/42-intake-form`. Commits follow Conventional Commits. The
   `git-workflow` skill has the details.
4. **The git hooks are the gate.** Every `git commit` runs the fast checks on
   the files you staged: file hygiene, Ruff, the uv lockfile, a secret scan,
   and Prettier for files under `web/`. If a hook fixes a file, the commit
   stops; look at the change, `git add` it, and commit again. Every `git push`
   runs the whole `make check` first, and the push stops if it fails. Never
   skip a hook with `--no-verify`.
5. **Open a pull request** that says `Closes #42`, and fill in the template.
   Never commit to `main`.
   GitHub Actions does not run on its own; the
   [`ci-cd` skill](https://github.com/BekScripts/taban-studio/blob/main/.agents/skills/ci-cd/SKILL.md)
   says when to start it by hand.
6. **Sign off the final commit.** When everything is committed and pushed, run:

   ```bash
   make signoff
   ```

   It checks that your working tree is clean and your last commit is on
   GitHub, runs `make check` once more, and then posts a green
   `local/make-check` check on that commit. The pull request shows it in its
   checks list. If `gh` is missing or not signed in, it tells you how to fix
   that and posts nothing.
7. **Add the report** to the pull request's description, in the format at the
   end of [AGENTS.md](https://github.com/BekScripts/taban-studio/blob/main/AGENTS.md#reporting-back).
8. **Only Aziz merges.** That closes the issue.

Read `AGENTS.md` before your first task. It holds the rules every person and
every AI agent in this repository follows.

## When something goes wrong

### corepack is missing

**You see** `corepack: command not found`, or a corepack error such as
`Cannot find matching keyid`, when you run `make setup`.

**Fix:** install pnpm 11.29.0 directly:

```bash
PNPM_VERSION=11.29.0 sh -c "$(curl -fsSL https://get.pnpm.io/install.sh)"
```

Open a new terminal and check that `pnpm --version` prints `11.29.0`. From now
on, add `PNPM=pnpm` to every `make` command that touches the web side:

```bash
make setup PNPM=pnpm
make check PNPM=pnpm
```

The push hook runs plain `make check`, so also make the setting permanent for
your shell: add `export PNPM=pnpm` to `~/.zshrc` and open a new terminal.

### The wrong Node version

**You see** `WARN Unsupported engine` from pnpm, mentioning
`wanted: {"node":">=24 <25"}`, or `corepack: command not found` after
installing a newer Node.

**Fix:** run `node --version`. If it does not start with `v24`, install
Node 24 from [nodejs.org](https://nodejs.org/), open a new terminal, and run
`make setup` again. The required version is pinned in `web/.node-version`, so
a version manager that reads that file, such as `fnm` or `nvm`, picks it up
for you.

### Port 8000 is already in use

**You see** `address already in use` when you run `make docs` or
`uv run taban-studio`. Or the API starts cleanly, but `curl` gets something
other than `{"status":"ok"}`, such as an HTML `Not Found` page. On macOS a
program listening on `0.0.0.0:8000` does not stop the API from starting, so
that program can answer your request instead.

**Fix:** find what is on port 8000:

```bash
lsof -nP -iTCP:8000 -sTCP:LISTEN
```

If it is the docs server or the API still running in another terminal, stop
it with `Ctrl+C` in that terminal. If it is a different program, run the API
on another port: change `API_PORT=8000` to `API_PORT=8001` in your `.env`,
start the API again, and call `curl http://127.0.0.1:8001/health`.

### A check says it is waiting

**You see** `queue: make check is waiting for …`.

**Fix:** nothing. Another worktree is running a heavy check, and they run one at
a time so the Mac doesn't run out of memory. Yours starts when that one ends.

### A push or `make signoff` takes minutes

**You see** `git push` or `make signoff` sit for several minutes, though
`make check` on its own finishes in under a minute.

**Fix:** your Mac most likely went to sleep while it ran. On battery, a Mac
that sleeps only wakes for a few seconds at a time, and the checks run only
in those seconds. Keep it plugged in and awake, or run the command with
`caffeinate`, which keeps it awake until the command ends:

```bash
caffeinate -i make signoff
```
