# 0009. Local git hooks as the gate, hosted CI on demand

- Status: Accepted; what `make check` covers, Python 3.12, and when a hosted run
  is worth it, superseded by [ADR 0031](0031-the-local-gate-covers-hosted-ci.md);
  while the repository is public, hosted CI only on demand, superseded by
  [ADR 0032](0032-hosted-ci-beside-the-local-gate.md)
- Date: 2026-12-06

## Context

Until now, every push to `main` and every pull request started the CI workflow
on GitHub Actions: lint, types, import rules and tests on Python 3.12 and 3.13,
the web checks, and the contract freshness check. The docs workflow ran on
every push to `main` that touched the docs or the code. Aziz wants to stop
spending Actions minutes on checks the developer's machine can run.

`make check` already runs every one of those checks locally; the CI jobs call
the same `make` targets (ADR 0003 and the `ci-cd` skill). A
`.pre-commit-config.yaml` existed, but `make setup` did not install it, so the
hooks ran only on machines where someone had installed them by hand.

The pull request still needs a visible signal that the gate passed, for the
reviewer and for the orchestrator's reports. This private repository's GitHub
plan has no branch protection or rulesets, so no check, hosted or not, can be
made required.

## Decision

We will make the local git hooks the gate, and run hosted CI only on demand:

- **`make setup` installs two hooks** with pre-commit. The commit hook runs
  fast checks on the staged files: file hygiene, Ruff, the uv lockfile check,
  `gitleaks` for secrets, and the repo's pinned Prettier for files under
  `web/`. The push hook runs the whole `make check`, including mypy, which
  moves out of the commit stage because it checks the whole workspace.
- **`make signoff` posts the result to GitHub.** On a clean working tree whose
  `HEAD` is already pushed, it runs `make check` and posts the commit status
  `local/make-check` = `success` for `HEAD` with `gh api`. The status names no
  machine, user or path.
- **Both workflows trigger only on `workflow_dispatch`.** Their jobs are
  unchanged, so `gh workflow run ci.yml --ref <branch>` still runs the full
  suite on Linux with Python 3.12 and 3.13. It is worth running for a
  dependency or toolchain change, or anything that might behave differently on
  Linux.
- **"Done" means** the hooks passed and `make signoff` posted a green status on
  the pull request's final commit (`AGENTS.md`, Reporting back).
- **Hooks are never skipped.** No `--no-verify`; a wrong hook is fixed in its
  own commit.

## Alternatives considered

- **Keep CI on every pull request.** The cleanest signal, and the one this
  replaces. It lost on cost: it spends Actions minutes on every push for checks
  that already pass locally.
- **CI on pull requests only, with tighter path filters.** Fewer minutes, but
  still minutes on every pull request, and finer filters are the kind that go
  silently stale (the `ci-cd` skill's transitive dependency trap).
- **A self-hosted runner.** No minutes spent, and a real required check if the
  plan ever allows one. But it is a machine to keep running, patched and
  secure, for a two-person team; out of scope for this task.
- **Hooks without a posted status.** Simpler, but nothing on the pull request
  would say whether the gate passed; the reviewer would have to take the
  report's word for it.
- **Posting the status from the push hook.** Every push would post one without
  being asked, including pushes of work in progress, and a hook that needs
  network access and a signed-in `gh` is a hook people learn to skip.

## Consequences

- No Actions minutes are spent unless someone chooses to spend them.
- **Hooks can be skipped.** `git commit --no-verify` and `git push --no-verify`
  bypass them, and a clone that never ran `make setup` has none. The rule
  against skipping, and the `local/make-check` status, are social controls,
  not technical ones. A status can be posted by anyone with write access, and
  GitHub cannot require it on this plan.
- **Everyone checks on their own machine,** not one clean Linux runner. A
  stale virtualenv, an untracked file or a macOS-only behaviour (a
  case-insensitive file system) can let something pass locally that would fail
  on Linux. The push hook checks the working tree rather than exactly the
  pushed commits; `make signoff` refuses a dirty tree, so its status is for
  the commit it checked.
- **Only one Python version is tested by default:** the developer's 3.13.
  Python 3.12 is still supported and still in the CI matrix, but is checked
  only when CI is run by hand. mypy still targets 3.12.
- The docs site is no longer rebuilt on every push to `main`; it is built by
  `make docs-build` locally, and by hand with `gh workflow run docs.yml`.
- A push now takes as long as `make check`, and the first `make setup` builds
  the hook environments, including gitleaks with pre-commit's own Go toolchain.
- If the plan changes to allow branch protection, `local/make-check` can be
  made a required check without changing this design.
