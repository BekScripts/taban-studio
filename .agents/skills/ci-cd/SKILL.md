---
name: ci-cd
description: Change the git hooks or GitHub Actions workflows, run CI by hand, debug a failing check, or set up release automation. Covers the local gate (hooks and make signoff), when manual CI is worth running, the workflow layout, action pinning, permissions, caching with uv, path-filtered jobs for the monorepo, and publishing. Use when the task mentions CI, GitHub Actions, a git hook, pre-commit, make signoff, a failing build, a workflow file, deployment, or releasing.
---

# CI/CD

**Ask before changing anything in `.github/workflows/`.** A broken workflow
blocks every branch in the repo, and the failure often shows up on someone
else's PR rather than yours.

## The gate is local

The git hooks and `make signoff` are the gate (ADR 0009, ADR 0031). GitHub
Actions runs only when someone starts it by hand, so it spends no minutes by
default.

| Stage | Runs | Defined in |
| --- | --- | --- |
| commit | Staged files only: file hygiene, `ruff check --fix`, `ruff format`, `uv-lock`, `gitleaks`, and the repo's Prettier under `web/` | `.pre-commit-config.yaml`, `default_stages: [pre-commit]` |
| push | `make check`, `always_run`, no filenames | `.pre-commit-config.yaml`, `stages: [pre-push]` |
| sign-off | `make signoff`: on a clean, pushed `HEAD`, runs `make check`, then posts the commit status `local/make-check` = `success` with `gh api`, unless the run left the tree dirty or `HEAD` moved | `scripts/signoff.py` |

`make setup` installs both hooks (`pre-commit install --install-hooks`).

- **Never skip a hook** with `--no-verify` or `SKIP=`. If a hook is wrong, fix
  the hook in its own commit.
- **A commit hook must stay fast and file-scoped.** Anything that checks the
  whole workspace (mypy, the test suite, `check-contracts`) belongs at push,
  through `make check`, not at commit.
- **Heavy checks run one at a time on a computer.** `make check` and the other
  heavy targets go through `scripts/heavy_check.py` (`QUEUE` in the `Makefile`),
  which waits for any other worktree's check to end. Put a new heavy target
  through it too, as a pair: `x`, which queues, and `x-now`, the work.
- **A new hook is a new dependency.** Vet it as the `dependency-management`
  skill describes, pin its `rev`, and prefer a `local` hook that runs a tool the
  repo already pins over a second copy of it.
- The push hook checks the working tree, not exactly the commits being pushed.
  `make signoff` closes that gap: it refuses a dirty tree, before `make check`
  and again after it, so the status it posts is for the commit it checked.
- **`check-locks` stays first in `check-now`.** `uv run` and `pnpm run` rewrite a
  stale lockfile and carry on, so any later place would check the wrong file.
- `local/make-check` is informational. This private repository's plan has no
  branch protection, so GitHub cannot require it; the reviewer reads it.

## Running CI by hand

```bash
gh workflow run ci.yml --ref <branch>     # lint, types, tests, web, contracts
gh workflow run docs.yml --ref main       # strict docs build
gh run watch                               # follow the run you just started
```

It spends the account's Actions budget, so it is rare. Worth it only when the
local gate cannot tell you:

- a dependency or toolchain change: `uv.lock`, `web/pnpm-lock.yaml`, the
  Python, Node or pnpm version, a pinned action;
- something that might differ on Linux: file name case, paths, line endings,
  shell behaviour in the Makefile.

Not worth it for an ordinary change that `make check` already passed.

On a branch, the path filter compares against the merge-base with `main`, so
the jobs that run match the branch's changes. Run on `main` itself, it sees
only the last commit.

## Workflows

| File | Trigger | Does |
| --- | --- | --- |
| `ci.yml` | `workflow_dispatch` only | the `quality` job (lint, types, import-linter) when the Python side or `contracts/` changed; the `test` (`make test-ci`), `web` (`make check-web`) and `contracts` (`make check-contracts`) jobs, which install both sides, when either side or `contracts/` changed |
| `docs.yml` | `workflow_dispatch` only | build the docs site (deploy is commented out until Pages is enabled) |

Both cancel an older run on the same ref when a newer one starts.

There is no release workflow. Taban Studio is a private app, not a published
package, and every distribution carries `Private :: Do Not Upload`.

## The local/CI contract

**Every CI check must be runnable locally through `make`.** If CI runs something
you cannot reproduce with one command, you have built a debugging trap — someone
will spend an hour pushing commits to find out what the runner does differently.

`make check` is the contract. The push hook and `make signoff` call it; the
manual CI workflow runs the same checks. Adding a check means adding it to
`check-now` in the Makefile, and so to the push hook, in the same change.

`tests/unit/test_gate_parity.py` holds this. It fails if:

- a workflow runs a command that `check-now` doesn't reach. A step that checks
  nothing goes in its `SETUP` list, with the reason;
- a workflow has any trigger but `workflow_dispatch`. Nothing may spend Actions
  minutes without a person starting it;
- the matrix, or a `requires-python`, names another Python version than
  `.python-version`, which is the one `make check` runs;
- a `ci.yml` job that runs `make test-ci`, `make check-web` or
  `make check-contracts` doesn't first install the web side, in the same three
  steps (pnpm, Node, the frozen install), or doesn't run for a change to either
  side. Each of those checks uses both sides: some Python tests run the real
  site builder, and some web tests start the API;
- the final `ci` job doesn't wait for every other job in `ci.yml`.

It doesn't look at any other action (`uses:`). Changing the pin of
`pnpm/action-setup` or `actions/setup-node` means changing the test's
`WEB_INSTALL` too.

## Security rules

**Pin third-party actions to a full commit SHA**, with the version in a comment.
A tag is mutable — whoever controls the repo can repoint `v4` at any code, and
it runs with your secrets:

```yaml
- uses: astral-sh/setup-uv@v7          # mutable, avoid
- uses: astral-sh/setup-uv@e92bbb8...  # pinned  (v7.1.2)
```

`actions/*` from GitHub itself may use a major tag.

**Set the narrowest `permissions:` block that works.** Default to
`contents: read` at the workflow level and widen per-job only where needed.

**Never put a secret in a workflow file.** Use `secrets.*`, and prefer OIDC over
long-lived tokens — `id-token: write` plus PyPI trusted publishing means no
token exists to leak.

**Never run untrusted code with secrets.** `pull_request_target` and
`workflow_run` run with write permissions against a fork's code. Avoid both
unless you know exactly why you need them.

## Monorepo builds

`ci.yml` currently uses coarse `dorny/paths-filter` checks: docs-only changes
skip the expensive jobs, a Python change runs every job, a `web/` change
(outside `web/mockups/`) runs every job but `quality`, and a change to the
`Makefile` or `ci.yml` runs them all. A change under `contracts/` (or to the
generated `docs/reference/site-file.md` or `docs/reference/themes.md`) runs
every job, because both sides test against the shared samples and
`check-contracts` covers the generated pages. Excluding a path needs
`predicate-quantifier: every`, which is why the web filter is its own step. A
new job goes in the final `ci` gate's `needs` list. That is the right
default for a workspace with few packages — a per-package matrix costs more in
maintenance than it saves in minutes until the suite is genuinely slow.

When you do split it per package, know the trap: **path filters miss transitive
dependencies.** If `taban_services` imports `taban_domain`, a change to
`taban_domain` must also retest `taban_services`. The filter has to encode that, and it has to be updated in the
same commit that adds the dependency to `pyproject.toml`. Forget, and CI reports
green on a break.

This is the main reason not to split early. A coarse filter that always runs
everything is never wrong; a stale fine-grained one is silently wrong.

## Caching

`setup-uv` with `enable-cache: true` handles the dependency cache, keyed on
`uv.lock`. On the web side, `actions/setup-node` with `cache: pnpm` caches the
pnpm store, keyed on `web/pnpm-lock.yaml`; `pnpm/action-setup` must run first so
pnpm exists when the cache is resolved. Don't hand-roll `actions/cache` for
either. Never cache anything
keyed on something mutable, and never cache test results.

## Debugging a failure

1. Read the actual error, not the summary — expand the failing step, or
   scroll up in the hook's output.
2. Reproduce locally: `make check`. Most failures reproduce immediately.
3. If it only fails in CI, the difference is environment: a missing service, an
   env var, or filesystem case sensitivity (macOS is case-insensitive, the
   runner is not). The Python version is the same, 3.13.
4. Fix the cause. **Never** disable a check, add `continue-on-error`, or mark a
   test skipped to get a green tick. If a check must be temporarily disabled,
   say so explicitly and open an issue.

## Checklist

- [ ] Every CI check runs locally via `make`, and so in the push hook
- [ ] Commit hooks stay fast and file-scoped; whole-workspace checks run at push
- [ ] Third-party actions pinned to a full SHA with a version comment
- [ ] `permissions:` is minimal
- [ ] No secret literal; OIDC preferred over tokens
- [ ] Path filters updated if package dependencies changed
- [ ] No `continue-on-error` added to hide a failure
- [ ] Workflow changes confirmed with the user before merging
