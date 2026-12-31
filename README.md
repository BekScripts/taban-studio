# taban-studio

> Internal Taban Digital tool that generates, adjusts, and publishes websites for local service businesses.

The Taban Digital team enters a client's details and media, Taban Studio generates a
complete website, the team adjusts it, and Taban Studio publishes it to the
client's domain. Clients never log in.

A Python back end (FastAPI, at the repo root) and a TypeScript front end (a pnpm
workspace in `web/`) live side by side and share no source code.

## Prerequisites

| Tool | Version | Install |
| --- | --- | --- |
| [uv](https://docs.astral.sh/uv/) | 0.11 or later | `curl -LsSf https://astral.sh/uv/install.sh \| sh` |
| [Node.js](https://nodejs.org/) | 24 (pinned in `web/.node-version`) | any version manager that reads `.node-version`, e.g. `fnm` or `nvm` |
| make, git | any recent | Xcode Command Line Tools on macOS |
| [PostgreSQL](https://www.postgresql.org/) | 17 | `brew install postgresql@17` on macOS (don't start the service); see [Database](docs/reference/database.md#postgresql-17) for Linux |

uv installs the Python version from `.python-version` for you. pnpm needs no
separate install: corepack, which ships with Node 24, runs the version pinned in
`web/package.json`.

## Quick start

New to the project? Follow
[Set up your machine](docs/tutorials/set-up-your-machine.md) instead: it walks
through every step, how work flows here, and the most likely setup failures.

```bash
git clone https://github.com/BekScripts/taban-studio.git
cd taban-studio
make setup               # install dependencies and git hooks, link agent skills, create .env and .env.owner
make check               # every check on both sides — what the push hook runs
```

Start the database, then the API, and call it:

```bash
make db               # PostgreSQL 17 on 127.0.0.1:54317, data in .local/postgres; leave it running
uv run taban-studio   # in a second terminal: serves on http://127.0.0.1:8000 (API_HOST, API_PORT)
curl http://127.0.0.1:8000/health    # {"status":"ok"}
```

## Layout

```
src/taban_studio/     the FastAPI app — the deployable
tests/                tests for src/, split unit/ and integration/
packages/             Python packages: taban-domain, taban-data-access,
                      taban-api-clients, taban-services
web/                  the front end: one pnpm workspace
  packages/sections/  section components, and themes as CSS custom properties
  packages/site-types/  site file types and the theme catalogue, generated from contracts/
  mockups/            design mockups — not shipped, not checked
contracts/            site file and theme contracts (generated) and shared samples
scripts/              maintenance scripts, e.g. the contract exporter
docs/                 mkdocs site, organised by Diátaxis type, plus ADRs
.agents/skills/       the skills every agent follows (single source of truth)
```

Python packages have three linked names — directory `taban-api-clients`,
distribution `taban-api-clients`, import `taban_api_clients`:

```python
from taban_api_clients import Client
```

Their dependency direction is enforced by import-linter; see
[docs/explanation/architecture.md](docs/explanation/architecture.md).

## Commands

| Command | What it does |
| --- | --- |
| `make setup` | First-time install of both sides |
| `make check` | The whole gate: `check-locks`, `check-python`, `check-web`, `check-contracts`, then `docs-build`. The push hook runs it |
| `make signoff` | Run `make check` on the pushed `HEAD` and post a green `local/make-check` status to the PR |
| `make check-python` | Ruff, format check, mypy, import-linter, pytest |
| `make check-web` | ESLint, Prettier check, TypeScript type check, Vitest |
| `make sync` | Reinstall both sides after dependency changes |
| `make test` | pytest with coverage |
| `make lint` / `make format` | Ruff check / Ruff and Prettier write |
| `make types` | mypy strict |
| `make imports` | import-linter layer contracts |
| `make contracts` | Regenerate the site file and theme contracts, reference pages and TypeScript types |
| `make theme-preview` | Write `.preview/themes.html`, the themes side by side |
| `make sections-preview` | Write `.preview/sections.html`, every sample page in every theme |
| `make build-site SITE=… MEDIA=… OUT=…` | Build a static site folder from a site file and a media folder |
| `make build-fixtures` | Build the three fixture sites into `build/fixtures/` |
| `make catalog` | Build the section catalog into `build/catalog/` |
| `make docs` | Serve the docs site locally |
| `make sync-skills` | Re-link `.agents/skills/` into `.claude/skills/` |

Full list: `make help`, or [docs/reference/commands.md](docs/reference/commands.md).
Settings: [docs/reference/configuration.md](docs/reference/configuration.md).

## Working with AI agents

Instructions live in [AGENTS.md](AGENTS.md), which every agent reads
(`CLAUDE.md` imports it, `.github/copilot-instructions.md` points at it).

Skills live **once** in [.agents/skills/](.agents/skills/) and load on demand.
Codex and Copilot read that directory natively; Claude Code only reads
`.claude/skills/`, so `make sync-skills` symlinks each skill across. There is
one copy of every skill on disk.

To add a rule, put it in the relevant skill rather than in AGENTS.md, and keep
AGENTS.md to facts that apply to every task.
