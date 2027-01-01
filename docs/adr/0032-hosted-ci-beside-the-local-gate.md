# 0032. Hosted CI runs beside the local gate while the repository is public

- Status: Accepted, for as long as the repository is public
- Date: 2026-12-31
- Supersedes: in [ADR 0031](0031-the-local-gate-covers-hosted-ci.md) and
  [ADR 0009](0009-local-gate.md), only a person starting a hosted run, and when
  a hosted run is worth it. Both apply again when the repository is private

## Context

ADR 0009 and ADR 0031 kept GitHub Actions for a person to start, because a
private repository pays for its minutes. On 2026-12-31 Aziz made the repository
public while it is in development, to be private again at completion. Standard
hosted runners are free for a public repository.

The whole gate runs on one Mac, one heavy check at a time, and several agent
sessions wait for each other there. Hosted runs could take that work over, but
only if they are known to give the same answer. They have run rarely, and a
fault went unseen for that reason (the hosted `test` job lacked the web side
until #119).

A public repository also lets anyone open a pull request, and a workflow runs
the code that the pull request brings.

## Decision

- **Hosted CI runs by itself, and blocks nothing.** `ci.yml` starts on a pull
  request, on a push to `main`, and by hand. `docs.yml` stays manual. `make check`,
  the hooks and `make signoff` are still the whole gate, unchanged.
- **Only the owner's own work runs.** Every job repeats one guard: this
  repository; and a pull request whose branch is here and whose author is the
  owner, a push to `main`, or a run the owner started. A field missing from the
  event means no run. `pull_request_target` is never used.
- **A run can do nothing but read the code.** `contents: read` for every job, no
  secret, every action pinned to a commit, a time limit on every job, standard
  runners only. No expression is written into a command.
- **It tests the pull request's own last commit,** not GitHub's merge of it,
  because that is the commit `make signoff` checks. The push to `main` then tests
  the merged result.
- **It runs everything `make check` runs.** A pull request may skip the tests, web
  and contracts jobs only if every file it changes is on a short list that no
  test reads. An unknown file, or no answer, means every job. `main` and a run
  started by hand skip nothing.
- **The final `CI` job fails unless every needed job passed.** A job skipped
  without permission counts as a failure.
- **`tests/unit/test_gate_parity.py` holds all of this,** and now compares the
  gate and the workflow in both directions.
- **Four real pull requests prove it:** one docs-only, one web-heavy, one
  database, one dependency or lockfile change. Each records the local and hosted
  results for one commit. Any difference is a mismatch, and is fixed. Only the
  orchestrator may accept one instead, when it comes from code that differs
  between macOS and Linux and that code is named.

Making hosted CI the gate, or reducing the local one, is a later decision, after
that proof and Aziz's yes.

### Going back to manual only

Do this **before** the repository is made private:

1. If `CI` was ever made a required check, Aziz removes that first. Otherwise
   every pull request waits for a run that never comes.
2. In one pull request:
    - in `ci.yml`, cut `on:` back to `workflow_dispatch:` alone, and correct the
      comment above it. Leave the guards, pins, limits and final rule;
    - in `tests/unit/test_gate_parity.py`, make the `ci.yml` entry of `TRIGGERS`
      `{"workflow_dispatch": None}`;
    - put back the wording that Actions runs only by hand: `AGENTS.md`, the
      `ci-cd`, `git-workflow`, `testing`, `frontend-package`, `site-schema-change`
      and `config-and-secrets` skills, `.pre-commit-config.yaml`,
      `scripts/signoff.py`, `web/mockups/README.md`, and the commands,
      architecture and set-up pages;
    - change this record's status to say it has ended, and that ADR 0031 applies
      in full again.
3. Run `make check` and `make signoff`, and merge.
4. Check that the merge started no run: `gh run list --limit 5`.
5. Aziz makes the repository private.

## Alternatives considered

- **`pull_request_target`.** It gives a fork's pull request the base
  repository's token and secrets. Nothing here needs either.
- **Any branch in this repository, whoever the author.** Anyone can open a pull
  request from a branch that is already here. Naming the owner costs nothing
  while there is one developer; a second one is added on purpose.
- **GitHub's merge commit, its default.** It would find a clash with `main`
  sooner, but local and hosted results would be for different code.
- **The old path filters, one list per side.** They missed files that tests read,
  such as `fixtures/` and `.env.example`, and a missed file passes unseen. A list
  of what may be skipped fails the other way: too much runs.
- **Letting `paths-filter` ask GitHub's API for the changed files.** It needs a
  second permission. Comparing with git needs none.
- **Grouping runs by branch name.** A fork can name its branch `main`, and its
  run would cancel ours before any guard is read.
- **Making `CI` required now.** Nothing yet shows that the two sides agree.

## Consequences

- Faults that show only on Linux, or in a clean checkout, are found on every pull
  request that runs the tests.
- For now each change is checked twice, and the Mac does no less work.
- **GitHub counts a skipped check as passed.** For a fork's pull request every job
  is skipped, so `CI` looks green there though nothing ran. Before `CI` is made a
  required check, that must be settled.
- Run logs and `coverage.xml` can be read by anyone while the repository is
  public. Tests must go on using fictional data only.
- A docs page that a new test reads must be taken off the skip list by hand. Until
  then, a change to that page alone runs the test only after it reaches `main`.
- A branch older than this decision needs `main` merged in before its hosted
  result can be compared.
- `docs.yml` still reaches one action by tag: `upload-pages-artifact` calls
  `actions/upload-artifact@v4` itself. It runs only by hand, with read access.
