---
type: reference
title: Commands
---

# Commands

Every `make` target. Python targets wrap `uv run`, so the workspace environment
is always used. Web targets run `$(PNPM)` from inside `web/`; `PNPM` defaults to
`corepack pnpm` and can be overridden (the manual CI workflow passes `PNPM=pnpm`).

| Target | Runs |
| --- | --- |
| `make setup` | `uv sync --all-packages --all-groups`, `pnpm install --frozen-lockfile` in `web/`, `pre-commit install --install-hooks` (the commit and push hooks, with their environments built), links agent skills, creates `.env` and `web/apps/studio/.env.local` from their examples when absent |
| `make sync` | `uv sync --all-packages --all-groups`, then `pnpm install --frozen-lockfile` in `web/` |
| `make check` | `check-python`, `check-web`, then `check-contracts`; fails if any fails |
| `make signoff` | `scripts/signoff.py`: refuses unless `gh` is installed and signed in, the working tree is clean and `HEAD` is on `origin`; then runs `make check` and, if it passes, posts the commit status `local/make-check` = `success` ("make check passed locally") for `HEAD` with `gh api` |
| `make check-python` | `lint`, `format-check`, `types`, `imports`, `test` |
| `make check-web` | In `web/`: `pnpm run lint` (ESLint), `pnpm run format:check` (Prettier), `typecheck` (`tsc --noEmit`) in every workspace package and the root, `pnpm run test` (Vitest). Some tests call Python through `uv run`: the builder's site file validation, and `@solise/api-client`'s end-to-end test, which starts the API with `scripts/serve_test_api.py` |
| `make lint` | `ruff check .` |
| `make format` | `ruff format .`, `ruff check --fix .`, then `prettier --write .` in `web/` |
| `make format-check` | `ruff format --check .` |
| `make types` | `mypy` over `src`, `tests`, and any packages/scripts present |
| `make imports` | `lint-imports` — the import-linter contracts in the root `pyproject.toml` |
| `make contracts` | `scripts/export_contracts.py` writes `contracts/site-file.schema.json`, `docs/reference/site-file.md`, `contracts/themes.json`, `contracts/theme-tokens.schema.json`, `contracts/theme-override-cases.json`, `contracts/palettes.json`, `docs/reference/themes.md` and `contracts/openapi.json` (the API's spec, from an app built with default settings); then `generate` in `@solise/site-types` writes `web/packages/site-types/src/generated/`, and `generate` in `@solise/api-client` writes `web/packages/api-client/src/generated/`. `CONTRACTS_OUT=<dir>` writes them under another folder |
| `make check-contracts` | Runs `contracts` into a temporary folder (removed afterwards) and fails, naming each stale file, if any generated file differs from the checked-in one |
| `make theme-preview` | `preview` in `@solise/sections` writes `.preview/themes.html` (gitignored): every theme's swatches with contrast ratios, type scale, spacing, a button and a card |
| `make sections-preview` | `sections-preview` in `@solise/sections` writes `.preview/sections.html` (gitignored): every page of both valid samples in every theme, in preview mode, in frames 375px and 1280px wide |
| `make build-site SITE=… MEDIA=… OUT=…` | `build` in `@solise/builder`: validates the site file with `scripts/validate_site_file.py`, then writes a static site folder. Optional `BASE_URL=` (needed unless `PREVIEW=1`), `PREVIEW=1`, `YEAR=`, `CLEAN=1`. See [Build a static site](../how-to/build-a-site.md) |
| `make build-fixtures` | Runs `build-site` in publish mode for every `fixtures/sites/<slug>/`, into `build/fixtures/<slug>/` (gitignored), with `https://<slug>.example` as the base URL. See [Fixture sites](fixtures.md) |
| `make catalog` | `catalog` in `@solise/builder` validates the fixtures, prepares their media and writes the section catalog to `build/catalog/` (gitignored), replacing what was there. See [View the section catalog](../how-to/view-the-section-catalog.md) |
| `make check-reflow` | Runs `build-fixtures` and `catalog`, then `check-reflow` in `@solise/builder`: serves each built fixture and the catalog, opens every page in headless Chrome at 320, 375, 414, 768 and 1024px, prints each page's scroll width and the lines its main heading takes, checks at phone widths that the footer's last line is clear of the action bar and every price is on screen, checks at every width that no opening period wraps or leaves its box, checks that no page asks another host for anything before a tap and that each booking frame loads its calendar only when its button is tapped, scrolls every page with motion through at 375 and 1280px (and again with reduced motion, and without scroll-timeline support), checks the hero video's pause and play button by keyboard, and fails if any page is wider than the screen. Pages run in up to six headless browsers side by side (`--workers`), each site served once. Needs Chrome on the machine; not part of `make check` |
| `make studio` | `studio` in `@solise/studio` (`scripts/run-studio.ts`): starts the API (`uv run solise-digitals`, with `API_HOST=127.0.0.1` whatever the root `.env` says) and `next dev -H 127.0.0.1 -p 3000`, for work against a real Supabase project. Reads the root `.env` and `web/apps/studio/.env.local`. Once the team app answers, and every five seconds after, checks with `lsof` that every socket of every process it started listens on 127.0.0.1 only, and stops everything if one doesn't. Refuses to start if something already answers on port 3000. Ctrl-C stops both. See [Sign in to the team app locally](../tutorials/sign-in-locally.md) |
| `make studio-local` | `studio-local` in `@solise/studio`: the same, but with `scripts/serve_test_api.py` (the test API and a fake Supabase Auth, on free ports) in place of the API, and the team app given every setting itself. Needs no `.env` value and uses none: the test API reads no settings file or variable, and a setting given to `next dev` beats `web/apps/studio/.env.local`, which Next.js still loads if it exists. Prints the address, `http://127.0.0.1:3000`, and the fictional member's and admin's email and password. Ctrl-C stops everything. See [Sign in to the team app locally](../tutorials/sign-in-locally.md) |
| `make check-studio-local` | `check-local` in `@solise/studio`: starts `studio-local` on a free port and checks that the team app, the test API and the fake are listening; that every socket is on 127.0.0.1, before and after serving pages; that the fictional admin can sign in over HTTP; that nothing answers on any of the computer's network addresses; and that SIGINT to every process, as Ctrl-C sends it, stops them all and closes every port. Not part of `make check` |
| `make check-studio-browser` | `check-browser` in `@solise/studio`: builds the team app, starts `scripts/serve_test_api.py` (the API and a fake Supabase Auth) and `next start`, then drives headless Chrome: a signed-out visit lands on login, a wrong password is announced, keyboard-only sign-in reaches home, axe (contrast included) on login and home, no sideways scroll from 320 to 1280px, back after sign-out shows nothing protected, a revoked session ends at login, every request goes to the app itself, no CSP violation. Needs Chrome; not part of `make check` |
| `make fixtures-media` | `scripts/generate_fixture_media.py` regenerates every fixture's media with `ffmpeg`, which must already be installed. The files are committed |
| `make test` | `pytest --cov --cov-report=term-missing` |
| `make test-ci` | `pytest` with terminal and XML coverage reports |
| `make test-unit` | `pytest -m unit -q` |
| `make cov` | `pytest --cov --cov-report=html` |
| `make docs` | `mkdocs serve` |
| `make docs-build` | `mkdocs build --strict` |
| `make sync-skills` | Symlinks `.agents/skills/` into `.claude/skills/` |
| `make check-name NAME=<name>` | Checks a package name against PyPI and the stdlib. Succeeds only if it is free and clashes with nothing; otherwise prints why |
| `make clean` | Removes caches and build artifacts |

`make check` is the gate: the push hook runs it, and so does `make signoff`.
Every check in the manual CI workflow is reachable through it.

## Git hooks

`make setup` installs both, from `.pre-commit-config.yaml`.

| Hook | Runs |
| --- | --- |
| commit | On staged files only: large files, merge conflicts, TOML and YAML syntax, end of file, trailing whitespace, line endings, private keys; `ruff check --fix` and `ruff format`; `uv lock` check; `gitleaks` on the staged changes; Prettier `--write` on staged files under `web/` (outside `web/mockups/`), with the repo's pinned Prettier |
| push | `make check`, on the working tree, on every push |

`web/mockups/` is outside the pnpm workspace and is excluded from every web
check.

## Test markers

| Marker | Selects |
| --- | --- |
| `unit` | Pure logic; no network, database, or filesystem |
| `integration` | Touches a real dependency |
| `slow` | Takes over a second |

```bash
uv run pytest -m unit
uv run pytest -m "not slow"
```
