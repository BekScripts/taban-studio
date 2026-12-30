---
name: git-workflow
description: Branch, commit, or open a pull request. Covers branch naming, Conventional Commits, commit scope and granularity, PR descriptions, and the operations that always require confirmation first. Use when committing, branching, opening or updating a PR, writing a commit message, or asked about git history.
---

# Git workflow

## Always confirm first

Never do any of these without explicit approval, even if it seems obviously
right:

- committing or pushing when the user did not ask
- `push --force` (use `--force-with-lease` when approved)
- `rebase`, `reset --hard`, `commit --amend` on pushed commits
- deleting a branch, or anything that rewrites shared history
- committing directly to `main`

If you are on `main` and need to commit, create a branch first.

## Branches

```
<type>/<issue>-<short-description>    feat/42-intake-form
<type>/<short-description>            fix/health-route-typo
```

Types match commit types below. Lowercase, hyphenated, no personal names.
Work on an issue uses the first form, and happens in the issue's own git
worktree: `make worktree ISSUE=<n>` creates both, naming the branch from the
issue's title. The second is for anything without an issue. The whole procedure
is in `docs/how-to/work-an-issue.md`.

## Commits — Conventional Commits

```
<type>(<scope>): <subject>

<body>

<footer>
```

| Type | For |
| --- | --- |
| `feat` | new capability |
| `fix` | bug fix |
| `refactor` | behaviour unchanged |
| `test` | tests only |
| `docs` | documentation only |
| `chore` | tooling, dependencies, config |
| `ci` | workflow changes |
| `perf` | performance |

Scope is the member or area: `feat(billing):`, `fix(app):`, `chore(deps):`.

```
feat(billing): add cursor pagination to invoice listing

Offset pagination degraded past ~50k rows because the database still
scanned every skipped row. Cursor pagination keeps it constant-time.
```

Rules:

- Subject in the imperative, under 72 characters, no trailing period. "add
  pagination", not "added pagination" or "adds pagination".
- **The body explains why, not what.** The diff already shows what changed. If
  the change is self-evident, omit the body.
- Breaking change: `feat(api)!:` and a `BREAKING CHANGE:` footer explaining the
  migration.

## Granularity

One logical change per commit. A commit that fixes a bug, renames a variable,
and bumps a dependency cannot be reviewed, reverted, or bisected.

Keep separate: dependency upgrades, formatting-only changes, and behaviour
changes. Formatting mixed into a logic change hides the logic change.

## Before committing

```bash
git diff --staged   # read it — no debug prints, no secrets, no stray files
```

The commit hook then checks the staged files, and the push hook runs
`make check` (installed by `make setup`; see the `ci-cd` skill). If a hook
fixes a file, the commit stops: read the change, stage it, commit again.

**Never use `--no-verify`**, on commit or push, and never set `SKIP=` to dodge
a hook. A failing hook is either right, and the change needs fixing, or wrong,
and the hook needs fixing: in its own commit, with the reason in the body,
before the change that tripped it.

Never commit: `.env`, credentials, `.venv/`, editor config, commented-out code,
or a file you did not intend to touch.

## Pull requests

The description explains the change to someone with no context:

```markdown
## What
One paragraph on what changed.

## Why
The problem this solves. For an issue, `Closes #<n>` on a line of its own.

## How
Notable implementation decisions, and anything rejected along the way.

## Testing
What you ran, and what a reviewer should check by hand.

## Report
The end-of-session report, in the format at the end of `AGENTS.md`.
```

- Small PRs get real reviews; 2,000-line PRs get rubber-stamped.
- Self-review the diff before requesting review.
- Before asking anyone to look: push the final commit, then run
  `make signoff`, so the PR shows a green `local/make-check` status on it.
  GitHub Actions does not run on its own.
- Use the GitHub MCP server to open the PR and read review comments.

## Checklist

- [ ] Not on `main`; branch named by convention
- [ ] Hooks passed; no `--no-verify`, no `SKIP=`
- [ ] `make signoff` posted `local/make-check` on the PR's final commit
- [ ] Staged diff read; no secrets, debug output, or stray files
- [ ] Conventional Commit with correct type and scope
- [ ] Subject imperative and under 72 chars; body explains why
- [ ] One logical change per commit
- [ ] The PR says `Closes #<n>` and ends with the report
- [ ] User approved the commit/push
