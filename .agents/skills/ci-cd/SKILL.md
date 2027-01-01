---
name: ci-cd
description: Change the git hooks or GitHub Actions workflows, compare hosted CI with the local gate, debug a failing check, or set up release automation. Covers the local gate (hooks and make signoff), who can start a hosted run and when to start one by hand, the workflow layout, action pinning, permissions, caching with uv, path-filtered jobs for the monorepo, and publishing. Use when the task mentions CI, GitHub Actions, a git hook, pre-commit, make signoff, a failing build, a workflow file, deployment, or releasing.
---

# CI/CD

**Ask before changing anything in `.github/workflows/`.** A broken workflow
blocks every branch in the repo, and the failure often shows up on someone
else's PR rather than yours.

## The gate is local

The git hooks and `make signoff` are the gate (ADR 0009, ADR 0031). While the
repository is public, GitHub Actions runs the same checks beside it, for
comparison only: it blocks nothing (ADR 0032).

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
- `local/make-check` is informational: GitHub doesn't require it; the reviewer
  reads it. Branch protection is Aziz's own step, never an agent's.

## The hosted run beside it

`ci.yml` starts by itself on the owner's pull requests and on every push to
`main`. For a fork, or another author, every job is skipped. **A skipped check
looks green on GitHub**, so never read a fork's green `CI` as a pass.

The hosted run checks the pull request's last commit, as `make signoff` does, so
the two must agree: the same checks pass, with the same test counts and the same
coverage. If they differ:

1. Keep the first result on record, even if a second run agrees.
2. Find the cause and fix it. Don't run it again hoping for green.
3. If it comes only from code that differs between macOS and Linux, name that
   code. The orchestrator may accept the difference; you may not.

**Four pull requests prove that they agree** (#122): one docs-only, one
web-heavy, one database, one dependency or lockfile change. If yours is the next
of its kind, put this in its description, both columns for the same commit:

```markdown
| | Local (`make signoff`) | Hosted (link to the run) |
| --- | --- | --- |
| Commit | | |
| pytest: passed, failed, skipped | | |
| Coverage | | |
| Vitest: tests, files | | |
| `contracts: up to date` | | |
| Lockfiles, lint, format, types, imports, docs build | | |
| Python, uv, Node, pnpm, PostgreSQL | | |
```

Never make a change up to fill a kind, and never write a skipped job as passed.

**Start one by hand** only for the docs-only sample's counts (once), or after a
fix. It skips nothing:

```bash
gh workflow run ci.yml --ref <branch>
gh workflow run docs.yml --ref main       # strict docs build, kept as a page
gh run watch                               # follow the run you just started
```

## Workflows

| File | Trigger | Does |
| --- | --- | --- |
| `ci.yml` | the owner's pull requests, pushes to `main`, and by hand | `quality` (lint, types, import-linter, strict docs build), always; `test` (`make test-ci`), `web` (`make check-web`) and `contracts` (`make check-locks`, `make check-contracts`), unless a pull request changes only files on the skip list |
| `docs.yml` | `workflow_dispatch` only | build the docs site (deploy is commented out until Pages is enabled) |

Both cancel an older run on the same ref when a newer one starts.

There is no release workflow. Taban Studio is a private app, not a published
package, and every distribution carries `Private :: Do Not Upload`.

## The local/CI contract

**Every CI check must be runnable locally through `make`.** If CI runs something
you cannot reproduce with one command, you have built a debugging trap — someone
will spend an hour pushing commits to find out what the runner does differently.

`make check` is the contract. The push hook and `make signoff` call it, and
`ci.yml` runs the same checks. Adding a check means adding it to `check-now` in
the Makefile, and so to the push hook, and to a job in `ci.yml`, in the same
change.

`tests/unit/test_gate_parity.py` holds this. It fails if:

- a workflow runs a command that `check-now` doesn't reach, or `ci.yml` lacks one
  that it does. A step that checks nothing goes in its `SETUP` list, with the
  reason;
- a workflow has any trigger but those in its `TRIGGERS`;
- a `ci.yml` job lacks the guard. The test evaluates it on sample events: the
  owner's own work runs, and a fork, another author or a missing field doesn't;
- a job widens the permissions, names a secret, has no `timeout-minutes`, or uses
  a runner other than `ubuntu-latest`;
- an action isn't pinned to a commit with its version, or a `run:` holds a `${{ }}`
  expression;
- the matrix, or a `requires-python`, names another Python version than
  `.python-version`, which is the one `make check` runs;
- a `ci.yml` job that runs `make test-ci`, `make check-web` or
  `make check-contracts` doesn't first install the web side, in the same three
  steps (pnpm, Node, the frozen install). Each of those checks uses both sides:
  some Python tests run the real site builder, and some web tests start the API;
- the skip list changes without the test, or the final `ci` job passes without
  every needed job.

It doesn't look at what an action (`uses:`) does. Changing the pin of
`pnpm/action-setup` or `actions/setup-node` means changing the test's
`WEB_INSTALL` too.

## Security rules

**Pin every action to a full commit SHA**, GitHub's own included, with the
release's version in a comment. A tag is mutable — whoever controls the repo can
repoint `v4` at any code, and it runs here:

```yaml
- uses: astral-sh/setup-uv@v7          # mutable, never
- uses: astral-sh/setup-uv@e92bbb8...  # v7.1.2
```

Read the SHA from the action's own release, not from another repository.

**Every job in `ci.yml` starts with the guard.** Copy it whole. It lets in the
owner's own pull requests, pushes to `main`, and runs the owner starts.

**Never write a `${{ }}` expression into a `run:`.** A branch name, a title or a
commit message would run as shell. Pass the value through `env:`.

**Print nothing private, and upload nothing new.** Anyone can read a run's logs
and files while the repository is public.

**Keep `permissions:` at `contents: read`**, for the workflow and so for every
job. Ask before widening it.

**Never put a secret in a workflow file.** Use `secrets.*`, and prefer OIDC over
long-lived tokens — `id-token: write` plus PyPI trusted publishing means no
token exists to leak.

**Never run untrusted code with secrets.** `pull_request_target` and
`workflow_run` run with write permissions against a fork's code. Avoid both
unless you know exactly why you need them.

## Monorepo builds

`ci.yml` has one question: may this pull request skip the `test`, `web` and
`contracts` jobs? It may if every file it changes is on the skip list in the
`changes` job: `docs/`, Markdown at the root, the agents' folders and
`web/mockups/`. The docs pages that a test reads, or that `make contracts`
writes, are taken back out of that list. Any other file, or no answer, runs
everything, and `main` and a run started by hand skip nothing.

So a new folder needs no change here. A new test that reads a docs page does: add
the page to the `pages` filter. A new job goes in the final `ci` job's `needs`
list and in its condition. That is the right default for a workspace with few
packages — a per-package matrix costs more in maintenance than it saves in
minutes until the suite is genuinely slow.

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
- [ ] Every `ci.yml` job has the guard and a `timeout-minutes`
- [ ] Every action pinned to a full SHA with a version comment
- [ ] `permissions:` is `contents: read`; no `${{ }}` in a `run:`
- [ ] No secret literal; OIDC preferred over tokens
- [ ] Path filters updated if package dependencies changed
- [ ] No `continue-on-error` added to hide a failure
- [ ] Workflow changes confirmed with the user before merging
