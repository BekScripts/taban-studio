.DEFAULT_GOAL := help
.PHONY: help setup sync check check-python check-web lint format format-check \
        types imports test test-ci test-unit cov docs docs-build sync-skills \
        check-name clean contracts check-contracts theme-preview sections-preview signoff \
        gh-setup worktree worktree-remove check-now check-locks check-reflow-now \
        check-studio-local-now check-studio-browser-now \
        build-site build-fixtures fixtures-media check-reflow catalog check-studio-browser studio \
        stack-check stack-check-now stack-digests stack-restore-from-s3 \
        server-secrets server-tailnet-key server-migrate server-up server-user-add server-user-password \
        server-status server-down server-backup-init server-backup server-backup-check \
        server-backups server-restore server-restore-test server-update server-rollback \
        server-timers studio-local check-studio-local db db-migrate db-revision team-add team-remove team-list

UV := uv

# pnpm runs through corepack, which ships with the Node version pinned in
# web/.node-version and reads the pnpm version from the packageManager field in
# web/package.json. CI installs pnpm itself and passes PNPM=pnpm.
PNPM ?= corepack pnpm
export COREPACK_ENABLE_DOWNLOAD_PROMPT := 0
# Run from inside web/: corepack resolves packageManager from the working
# directory, not from pnpm's --dir flag.
WEB := cd web && $(PNPM)

# Heavy checks run one at a time on this computer, whichever worktree starts
# them: $(call QUEUE,<name>) <command> waits for its turn. Each heavy target is a
# pair, `x`, which queues, and `x-now`, the work, which only `x` should call.
QUEUE = $(UV) run scripts/heavy_check.py --name "make $(1)" --
NOW = $(MAKE) --no-print-directory

# Optional trees, resolved at call time: mypy errors on a configured path that
# matches nothing, and packages/ and scripts/ may be absent or empty.
# Only real workspace members (a folder with a pyproject.toml) count: a renamed
# package leaves its old folder behind holding only __pycache__, and mypy fails
# on a src/ with no .py files in it.
PACKAGE_SRC := $(wildcard $(patsubst %/pyproject.toml,%/src,$(wildcard packages/*/pyproject.toml)))
EXTRA_SRC := $(PACKAGE_SRC) $(wildcard scripts/*.py) $(wildcard deploy/*.py deploy/tools/*.py)

# Files generated from the site file and theme models and the API. `make contracts` writes them under
# CONTRACTS_OUT (the repo by default); `make check-contracts` writes them to a
# temporary folder and compares. The hand-written contracts/examples/ is not here.
CONTRACTS_OUT ?= $(CURDIR)
CONTRACT_PATHS := contracts/site-file.schema.json docs/reference/site-file.md \
                  contracts/themes.json contracts/theme-tokens.schema.json \
                  contracts/theme-override-cases.json docs/reference/themes.md \
                  contracts/palettes.json contracts/openapi.json \
                  web/packages/site-types/src/generated \
                  web/packages/api-client/src/generated

# Fills an empty NAME= line in a settings file with a random value, in place.
define FILL_SECRET
import pathlib, secrets, sys
path, name = pathlib.Path(sys.argv[1]), sys.argv[2]
lines = path.read_text().splitlines()
path.write_text("".join(
    (f"{name}={secrets.token_urlsafe(24)}" if line == f"{name}=" else line) + "\n"
    for line in lines))
endef
export FILL_SECRET

define FILL_VALUE
import pathlib, sys
path, name, value = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
lines = path.read_text().splitlines()
path.write_text("".join(
    (f"{name}={value}" if line == f"{name}=" else line) + "\n"
    for line in lines))
endef
export FILL_VALUE

help:  ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
	  | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

setup:  ## First-time setup: install everything, the git hooks, and the agent skills
	$(UV) sync --all-packages --all-groups
	$(WEB) install --frozen-lockfile
	@$(UV) run scripts/worktree.py hooks
	$(MAKE) sync-skills
	@test -f .env || (cp .env.example .env && \
	  $(UV) run --no-sync python -c "$$FILL_SECRET" .env DATABASE_PASSWORD && \
	  $(UV) run --no-sync python -c "$$FILL_VALUE" .env BUILD_DIR \
	    "$$($(UV) run --quiet scripts/worktree.py build-dir)" && \
	  echo "created .env from .env.example, with a random DATABASE_PASSWORD and its BUILD_DIR")
	@test -f .env.owner || (cp .env.owner.example .env.owner && \
	  $(UV) run --no-sync python -c "$$FILL_SECRET" .env.owner DATABASE_OWNER_PASSWORD && \
	  echo "created .env.owner from .env.owner.example, with a random DATABASE_OWNER_PASSWORD")
	@test -f web/apps/studio/.env.local || \
	  (cp web/apps/studio/.env.example web/apps/studio/.env.local && \
	   echo "created web/apps/studio/.env.local from its .env.example")
	@echo "Ready. Run 'make check' to verify."

sync:  ## Reinstall the workspace after dependency changes
	$(UV) sync --all-packages --all-groups
	$(WEB) install --frozen-lockfile

check:  ## The whole gate, both sides; the push hook runs it. Waits if another heavy check is running
	@$(call QUEUE,check) $(NOW) check-now

# The lockfiles come first: `uv run` and `pnpm run` rewrite a stale one and carry on.
check-now: check-locks check-python check-web check-contracts docs-build

# UV_FROZEN, which the CI jobs set, would make uv pass a stale lockfile.
check-locks:  ## Fail if uv.lock or web/pnpm-lock.yaml is stale (does not touch your files)
	env -u UV_FROZEN $(UV) lock --check
	$(WEB) install --frozen-lockfile --lockfile-only

signoff:  ## Run make check, then post a green local/make-check status on the pushed HEAD, if the run changed nothing
	@$(call QUEUE,signoff) $(UV) run scripts/signoff.py

gh-setup:  ## Create the issue workflow's labels and milestones on GitHub; safe to run again
	@$(UV) run scripts/gh_setup.py

worktree:  ## Create and set up ../taban-studio-<n> for a ready issue: make worktree ISSUE=<n> [TYPE=fix]
	@test -n "$(ISSUE)" || { echo "usage: make worktree ISSUE=<number> [TYPE=fix]"; exit 2; }
	@$(UV) run scripts/worktree.py add "$(ISSUE)" $(if $(TYPE),--type "$(TYPE)")

worktree-remove:  ## Delete ../taban-studio-<n> once its pull request is merged: make worktree-remove ISSUE=<n>
	@test -n "$(ISSUE)" || { echo "usage: make worktree-remove ISSUE=<number>"; exit 2; }
	@$(UV) run scripts/worktree.py remove "$(ISSUE)" --apply

check-python: lint format-check types imports test  ## Python: Ruff, mypy, import-linter, pytest

# The type check comes first: it writes the Next.js types that ESLint's rules read.
check-web:  ## Web: ESLint, Prettier check, type check, Vitest
	$(WEB) --recursive --include-workspace-root --if-present run typecheck
	$(WEB) run lint
	$(WEB) run format:check
	$(WEB) run test

contracts:  ## Regenerate the site file, theme and API contracts, their reference pages, @taban/site-types and @taban/api-client
	$(UV) run scripts/export_contracts.py \
	  --schema "$(CONTRACTS_OUT)/contracts/site-file.schema.json" \
	  --docs "$(CONTRACTS_OUT)/docs/reference/site-file.md" \
	  --themes "$(CONTRACTS_OUT)/contracts/themes.json" \
	  --theme-schema "$(CONTRACTS_OUT)/contracts/theme-tokens.schema.json" \
	  --theme-cases "$(CONTRACTS_OUT)/contracts/theme-override-cases.json" \
	  --palettes "$(CONTRACTS_OUT)/contracts/palettes.json" \
	  --theme-docs "$(CONTRACTS_OUT)/docs/reference/themes.md" \
	  --examples "$(CURDIR)/contracts/examples/valid" \
	  --openapi "$(CONTRACTS_OUT)/contracts/openapi.json"
	$(WEB) --filter @taban/site-types run generate \
	  --schema "$(CONTRACTS_OUT)/contracts/site-file.schema.json" \
	  --example "$(CURDIR)/contracts/examples/valid/full.json" \
	  --themes "$(CONTRACTS_OUT)/contracts/themes.json" \
	  --theme-schema "$(CONTRACTS_OUT)/contracts/theme-tokens.schema.json" \
	  --palettes "$(CONTRACTS_OUT)/contracts/palettes.json" \
	  --out "$(CONTRACTS_OUT)/web/packages/site-types/src/generated"
	$(WEB) --filter @taban/api-client run generate \
	  --spec "$(CONTRACTS_OUT)/contracts/openapi.json" \
	  --out "$(CONTRACTS_OUT)/web/packages/api-client/src/generated"

check-contracts:  ## Fail if a generated contract file is stale (does not touch your files)
	@tmp=$$(mktemp -d) && trap 'rm -r "$$tmp"' EXIT && \
	$(MAKE) --no-print-directory contracts CONTRACTS_OUT="$$tmp" > "$$tmp/generate.log" 2>&1 \
	  || { cat "$$tmp/generate.log"; echo "check-contracts: generation failed"; exit 1; }; \
	files=$$( { find $(CONTRACT_PATHS) -type f 2>/dev/null; \
	            cd "$$tmp" && find $(CONTRACT_PATHS) -type f; } | sort -u ); \
	stale=0; \
	for file in $$files; do \
	  if ! cmp -s "$$file" "$$tmp/$$file"; then \
	    stale=1; echo "stale: $$file"; \
	    diff -u "$$file" "$$tmp/$$file" 2>&1 | sed -n '3,14p' | sed 's/^/    /'; \
	  fi; \
	done; \
	if [ $$stale -ne 0 ]; then \
	  echo "Generated contract files are out of date. Run 'make contracts' and commit the result."; \
	  exit 1; \
	fi; \
	echo "contracts: up to date"

theme-preview:  ## Write .preview/themes.html: the three themes side by side, for design review
	$(WEB) --filter @taban/sections run preview --out "$(CURDIR)/.preview/themes.html"

sections-preview:  ## Write .preview/sections.html: every sample page in every theme at 375px and 1280px
	$(WEB) --filter @taban/sections run sections-preview --out "$(CURDIR)/.preview/sections.html"

build-site:  ## Build a static site: make build-site SITE=<site file> MEDIA=<media folder> OUT=<output folder> [BASE_URL=https://…] [PREVIEW=1 [STAND_INS=1]] [YEAR=yyyy] [CLEAN=1] [REPORT=<file>]
	@test -n "$(SITE)" -a -n "$(MEDIA)" -a -n "$(OUT)" || \
	  { echo "usage: make build-site SITE=<site file> MEDIA=<media folder> OUT=<output folder> [BASE_URL=https://…] [PREVIEW=1 [STAND_INS=1]] [YEAR=yyyy] [CLEAN=1] [REPORT=<file>]"; exit 2; }
	@$(WEB) --silent --filter @taban/builder run build \
	  --site "$(abspath $(SITE))" --media "$(abspath $(MEDIA))" --out "$(abspath $(OUT))" \
	  $(if $(BASE_URL),--base-url "$(BASE_URL)") $(if $(PREVIEW),--preview) \
	  $(if $(STAND_INS),--stand-ins) $(if $(YEAR),--year "$(YEAR)") $(if $(CLEAN),--clean) \
	  $(if $(REPORT),--report "$(abspath $(REPORT))")

# The fixture sites: fixtures/sites/<slug>/site.json with its media/ beside it.
FIXTURES := $(patsubst fixtures/sites/%/site.json,%,$(wildcard fixtures/sites/*/site.json))

build-fixtures:  ## Build every fixture site in publish mode into build/fixtures/<slug>/
	@for slug in $(FIXTURES); do \
	  $(MAKE) --no-print-directory build-site \
	    SITE="fixtures/sites/$$slug/site.json" MEDIA="fixtures/sites/$$slug/media" \
	    OUT="build/fixtures/$$slug" BASE_URL="https://$$slug.example" CLEAN=1 || exit 1; \
	done

catalog:  ## Build the section catalog from the fixtures into build/catalog/
	@$(WEB) --silent --filter @taban/builder run catalog \
	  --fixtures "$(CURDIR)/fixtures/sites" --out "$(CURDIR)/build/catalog"

check-reflow:  ## Build the fixtures and the catalog, then fail if any page scrolls sideways from 320 to 1024px, or an opening period wraps (needs Chrome)
	@$(call QUEUE,check-reflow) $(NOW) check-reflow-now

check-reflow-now: build-fixtures catalog
	@$(WEB) --silent --filter @taban/builder run check-reflow \
	  --root "$(CURDIR)/build/fixtures" --site "$(CURDIR)/build/catalog"
	@$(WEB) --silent --filter @taban/sections run check-browser

studio:  ## Run the API and the team app against your Supabase project, on 127.0.0.1 only; Ctrl-C stops both. Reads .env and web/apps/studio/.env.local
	@$(WEB) --silent --filter @taban/studio run studio

studio-local:  ## Run the team app against the test API and a fake Supabase Auth, with fictional accounts, on 127.0.0.1 only; needs no .env values; Ctrl-C stops everything
	@$(WEB) --silent --filter @taban/studio run studio-local

check-studio-local:  ## Start studio-local, prove nothing listens beyond 127.0.0.1, sign in over HTTP, and check Ctrl-C stops everything
	@$(call QUEUE,check-studio-local) $(NOW) check-studio-local-now

check-studio-local-now:
	@$(WEB) --silent --filter @taban/studio run check-local

check-studio-browser:  ## Build the team app and drive it in headless Chrome against the test API and a fake Supabase Auth: sign-in by keyboard, axe, reflow, back button, hosts (needs Chrome)
	@$(call QUEUE,check-studio-browser) $(NOW) check-studio-browser-now

check-studio-browser-now:
	@NEXT_TELEMETRY_DISABLED=1 $(WEB) --silent --filter @taban/studio run check-browser

db:  ## Run the local PostgreSQL 17 on 127.0.0.1: creates .local/postgres, the roles and the database on first run, and migrates; Ctrl-C stops it
	@$(UV) run scripts/local_postgres.py serve

db-migrate:  ## Run every migration not yet applied, as the owner role from .env.owner
	@$(UV) run taban-studio-admin migrate

db-revision:  ## Draft the next migration from the tables in schema.py: make db-revision MESSAGE="add invoices"
	@test -n "$(MESSAGE)" || { echo 'usage: make db-revision MESSAGE="what the migration does"'; exit 2; }
	@$(UV) run scripts/local_postgres.py revision --message "$(MESSAGE)"

team-add:  ## Put someone on the team: make team-add USER_ID=<Supabase user id> EMAIL=<address> [ROLE=admin]
	@test -n "$(USER_ID)" -a -n "$(EMAIL)" || \
	  { echo "usage: make team-add USER_ID=<Supabase user id> EMAIL=<address> [ROLE=admin]"; exit 2; }
	@$(UV) run taban-studio-admin team add "$(USER_ID)" "$(EMAIL)" --role "$(or $(ROLE),member)"

team-remove:  ## Take someone off the team; their next request is refused: make team-remove USER_ID=<id>
	@test -n "$(USER_ID)" || { echo "usage: make team-remove USER_ID=<Supabase user id>"; exit 2; }
	@$(UV) run taban-studio-admin team remove "$(USER_ID)"

team-list:  ## Show everyone on the team
	@$(UV) run taban-studio-admin team list

stack-check:  ## Run the home server's stack here with throwaway secrets, and prove it: sign-in, round trip, roles, ports, backup and restore, clean stop (needs Docker; minutes)
	@$(call QUEUE,stack-check) $(NOW) stack-check-now

stack-check-now:
	@$(UV) run scripts/check_stack.py

stack-digests:  ## Pin the newest build of each third-party image tag in deploy/ (or CHECK=1 to only say which changed)
	@$(UV) run scripts/update_digests.py $(if $(CHECK),--check)

stack-restore-from-s3:  ## On the Mac, by Aziz: restore the newest server backup from the password manager's keys alone, then delete the copy (needs Docker)
	@$(UV) run scripts/restore_from_s3.py

# The home server only, as root: `sudo make server-…`, following
# docs/how-to/run-on-the-home-server.md. The server has no uv: deploy/stack.py
# needs only the system's own Python.
STACK := /usr/bin/python3 deploy/stack.py

server-secrets:  ## Server: create every missing secret in /etc/taban-studio/secrets; never prints one
	@$(STACK) secrets

server-tailnet-key:  ## Server: paste in a new Tailscale auth key for the team app's machine (it won't show)
	@$(STACK) tailnet-key

server-migrate:  ## Server: start the database and run every migration not yet applied
	@$(STACK) migrate

server-up:  ## Server: build the images from this checkout and start everything
	@$(STACK) up

server-user-add:  ## Server: create an account (asks for its password) and put it on the team: make server-user-add EMAIL=<address> [ROLE=admin]
	@test -n "$(EMAIL)" || { echo "usage: sudo make server-user-add EMAIL=<address> [ROLE=admin]"; exit 2; }
	@$(STACK) user-add "$(EMAIL)" --role "$(or $(ROLE),member)"

server-user-password:  ## Server: give an account a new password and sign it out everywhere: make server-user-password EMAIL=<address>
	@test -n "$(EMAIL)" || { echo "usage: sudo make server-user-password EMAIL=<address>"; exit 2; }
	@$(STACK) user-password "$(EMAIL)"

server-status:  ## Server: show each service and the last backup's age; fails unless all is well
	@$(STACK) status

server-down:  ## Server: stop everything; the data stays
	@$(STACK) down

server-backup-init:  ## Server: create the backup repository in the bucket, once
	@$(STACK) backup-init

server-backup:  ## Server: take a backup now, and tell healthchecks.io (the timer runs the same)
	@$(STACK) backup

server-backup-check:  ## Server: thin out old backups and check the rest (the weekly timer runs the same)
	@$(STACK) backup-check

server-backups:  ## Server: list the backups, oldest first
	@$(STACK) backups

server-restore:  ## Server: replace the data with a backup, after asking: make server-restore [SNAPSHOT=<id>] [WITHOUT_BACKUP=1]
	@$(STACK) restore --snapshot "$(or $(SNAPSHOT),latest)" $(if $(WITHOUT_BACKUP),--without-backup)

server-restore-test:  ## Server: back up, restore into a second stack, sign in there, compare, and delete it
	@$(STACK) restore-test

server-update:  ## Server: back up, then switch to another version: make server-update REF=<tag, branch or commit>
	@test -n "$(REF)" || { echo "usage: sudo make server-update REF=<tag, branch or commit>"; exit 2; }
	@$(STACK) update "$(REF)"

server-rollback:  ## Server: go back to the version before the last update; the data stays
	@$(STACK) rollback

server-timers:  ## Server: install and start the nightly backup and the weekly check
	@$(STACK) timers

fixtures-media:  ## Regenerate the fixture sites' media with ffmpeg (the files are committed)
	$(UV) run scripts/generate_fixture_media.py

lint:  ## Ruff lint
	$(UV) run ruff check .

format:  ## Ruff and Prettier (writes)
	$(UV) run ruff format .
	$(UV) run ruff check --fix .
	$(WEB) run format

format-check:  ## Ruff format check (no writes)
	$(UV) run ruff format --check .

types:  ## mypy strict
	$(UV) run mypy src tests $(EXTRA_SRC)

imports:  ## import-linter: packages respect the layers (ADR 0004)
	$(UV) run lint-imports

test:  ## Full test suite with coverage
	$(UV) run pytest --cov --cov-report=term-missing

test-ci:  ## Test suite with an XML coverage report, for CI
	$(UV) run pytest --cov --cov-report=term-missing --cov-report=xml

test-unit:  ## Fast loop — unit tests only, no coverage
	$(UV) run pytest -m unit -q

cov:  ## Coverage report as HTML
	$(UV) run pytest --cov --cov-report=html
	@echo "open htmlcov/index.html"

docs:  ## Serve the docs site locally, on port 8000: make docs [DOCS_PORT=8001]
	$(UV) run mkdocs serve --dev-addr "127.0.0.1:$(or $(DOCS_PORT),8000)"

docs-build:  ## Build the docs site, and fail on a broken link
	$(UV) run mkdocs build --strict

sync-skills:  ## Symlink .agents/skills into .claude/skills for Claude Code
	@mkdir -p .claude/skills
	@find .claude/skills -maxdepth 1 -type l -delete
	@for dir in .agents/skills/*/; do \
	  name=$$(basename "$$dir"); \
	  ln -sfn "../../.agents/skills/$$name" ".claude/skills/$$name"; \
	done
	@echo "linked $$(ls -1 .agents/skills | wc -l | tr -d ' ') skills into .claude/skills/"

check-name:  ## Is a package name usable? make check-name NAME=<name>
	@test -n "$(NAME)" || { echo "usage: make check-name NAME=<name>"; exit 2; }
	@import=$$(echo "$(NAME)" | tr - _); \
	if $(UV) run --no-sync python -c "import sys; sys.exit(sys.argv[1] in sys.stdlib_module_names)" "$$import"; then :; \
	else echo "$(NAME): shadows the stdlib module '$$import', pick another"; exit 1; fi
	@code=$$(curl -s -o /dev/null -w '%{http_code}' "https://pypi.org/pypi/$(NAME)/json"); \
	case "$$code" in \
	  404) echo "$(NAME): free on PyPI, no stdlib clash" ;; \
	  200) echo "$(NAME): taken on PyPI, pick something more specific"; exit 1 ;; \
	  *)   echo "$(NAME): could not reach PyPI (HTTP $$code), do not assume it is free"; exit 2 ;; \
	esac

clean:  ## Remove caches and build artifacts
	rm -rf .pytest_cache .ruff_cache .mypy_cache htmlcov site dist build .coverage
	find . -type d -name __pycache__ -not -path "./.venv/*" -exec rm -rf {} +
