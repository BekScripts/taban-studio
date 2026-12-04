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

You need four tools. Open a terminal and check each one.

| Tool | Check with | You need |
| --- | --- | --- |
| git and make | `git --version` and `make --version` | any recent version |
| uv | `uv --version` | 0.11 or later |
| Node.js | `node --version` | `v24`, any minor version |
| corepack | `corepack --version` | any version (it comes with Node 24) |

You do not install Python yourself: uv reads `.python-version` and installs
the right Python (3.12 or newer) on its own. You do not install pnpm either:
corepack runs the exact version the repository pins.

If a check fails, install the missing tool:

- **git and make** on macOS: `xcode-select --install`.
- **uv**: `curl -LsSf https://astral.sh/uv/install.sh | sh`, then open a new
  terminal.
- **Node.js 24**: install it from [nodejs.org](https://nodejs.org/), choosing
  version 24. Node 25 and later no longer include corepack.

If `corepack --version` still fails with Node 24 installed, see
[corepack is missing](#corepack-is-missing) below before you go on.

## 2. Get the code

The repository is private. Ask Aziz for access to
`BekScripts/solise-digitals` on GitHub first, then clone it:

```bash
git clone https://github.com/BekScripts/solise-digitals.git
cd solise-digitals
```

Every command from here on runs in this `solise-digitals` folder.

## 3. Install everything

```bash
make setup
```

This installs the Python packages and the web packages, links the agent skills
into `.claude/skills/`, and creates your `.env` from `.env.example`. It ends
with:

```
Ready. Run 'make check' to verify.
```

## 4. Run every check

```bash
make check
```

This is exactly what CI runs on every pull request: Ruff, mypy, import-linter
and pytest on the Python side, then ESLint, Prettier, the TypeScript type check
and Vitest on the web side. It takes under a minute. Near the end, Vitest
prints:

```
 Test Files  1 passed (1)
      Tests  1 passed (1)
```

If any step fails, `make` stops and prints `Error`. Check
[When something goes wrong](#when-something-goes-wrong).

## 5. Open the docs site

```bash
make docs
```

Open <http://127.0.0.1:8000> in your browser. You are reading this page there
now. When you have looked around, go back to the terminal and press `Ctrl+C`
to stop the docs server. It uses port 8000, which the API needs next.

## 6. Start the API and call it

```bash
uv run solise-digitals
```

The server logs that it is running on `http://127.0.0.1:8000`. Leave it
running, open a second terminal in the same folder, and call the health route:

```bash
curl http://127.0.0.1:8000/health
```

It answers:

```json
{"status":"ok"}
```

Go back to the first terminal and press `Ctrl+C` to stop the server.

Your machine is set up.

## How work flows here

Now that the repository runs, this is how a change gets into it.

1. **The roadmap is the plan.**
   [The roadmap](../reference/site-system-roadmap.md) lists every task in
   order. The orchestrator plans the work and Aziz makes product decisions.
2. **One brief per task.** Each task arrives as a written brief. Save it in
   `.briefs/` at the repository root. That folder is gitignored, so a brief is
   never committed.
3. **One branch per task**, named `<type>/p<phase>-t<task>-short-name`, for
   example `chore/p0-t2-setup-conventions`. Commits follow Conventional
   Commits. The `git-workflow` skill has the details.
4. **`make check` passes before you push.** CI runs the same gate on the pull
   request.
5. **Open a pull request** and fill in the template. Never commit to `main`.
6. **Tick the task** in the roadmap when it is done, and change nothing else in
   that file.
7. **Send the report.** Every task ends with the report in the format at the
   end of [AGENTS.md](https://github.com/BekScripts/solise-digitals/blob/main/AGENTS.md#reporting-back).
8. **Only Aziz merges.**

Read `AGENTS.md` before your first task. It holds the rules every person and
every AI agent in this repository follows.

## When something goes wrong

### corepack is missing

**You see** `corepack: command not found`, or a corepack error such as
`Cannot find matching keyid`, when you run `make setup`.

**Fix:** install pnpm 11.29.0 directly, the same way CI does:

```bash
PNPM_VERSION=11.29.0 sh -c "$(curl -fsSL https://get.pnpm.io/install.sh)"
```

Open a new terminal and check that `pnpm --version` prints `11.29.0`. From now
on, add `PNPM=pnpm` to every `make` command that touches the web side:

```bash
make setup PNPM=pnpm
make check PNPM=pnpm
```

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
`uv run solise-digitals`. Or the API starts cleanly, but `curl` gets something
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
