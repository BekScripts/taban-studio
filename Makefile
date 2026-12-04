.DEFAULT_GOAL := help
.PHONY: help setup sync check check-python check-web lint format format-check \
        types imports test test-ci test-unit cov docs docs-build sync-skills \
        check-name clean

UV := uv

# pnpm runs through corepack, which ships with the Node version pinned in
# web/.node-version and reads the pnpm version from the packageManager field in
# web/package.json. CI installs pnpm itself and passes PNPM=pnpm.
PNPM ?= corepack pnpm
export COREPACK_ENABLE_DOWNLOAD_PROMPT := 0
# Run from inside web/: corepack resolves packageManager from the working
# directory, not from pnpm's --dir flag.
WEB := cd web && $(PNPM)

# Optional trees, resolved at call time: mypy errors on a configured path that
# matches nothing, and packages/ and scripts/ may be absent or empty.
# Only real workspace members (a folder with a pyproject.toml) count: a renamed
# package leaves its old folder behind holding only __pycache__, and mypy fails
# on a src/ with no .py files in it.
PACKAGE_SRC := $(wildcard $(patsubst %/pyproject.toml,%/src,$(wildcard packages/*/pyproject.toml)))
EXTRA_SRC := $(PACKAGE_SRC) $(wildcard scripts/*.py)

help:  ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
	  | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

setup:  ## First-time setup: install everything and wire up agent skills
	$(UV) sync --all-packages --all-groups
	$(WEB) install --frozen-lockfile
	$(MAKE) sync-skills
	@test -f .env || (cp .env.example .env && echo "created .env from .env.example")
	@echo "Ready. Run 'make check' to verify."

sync:  ## Reinstall the workspace after dependency changes
	$(UV) sync --all-packages --all-groups
	$(WEB) install --frozen-lockfile

check: check-python check-web  ## Everything CI runs, both sides — the gate before you push

check-python: lint format-check types imports test  ## Python: Ruff, mypy, import-linter, pytest

check-web:  ## Web: ESLint, Prettier check, type check, Vitest
	$(WEB) run lint
	$(WEB) run format:check
	$(WEB) --recursive --include-workspace-root --if-present run typecheck
	$(WEB) run test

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

docs:  ## Serve the docs site locally
	$(UV) run mkdocs serve

docs-build:  ## Build the docs site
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
