# 0031. The local gate covers every hosted check, and a hosted run is a rare backstop

- Status: Proposed
- Date: 2026-12-31
- Supersedes: in [ADR 0009](0009-local-gate.md), "`make check` already runs
  every one of those checks locally", the docs site being built only by hand,
  and when a hosted run is worth it

## Context

ADR 0009 made `make check` the gate and left GitHub Actions to be started by
hand. On 2026-12-31 the account's Actions budget ran out, and Aziz asked for
hosted runs only when nothing else will do.

That needs `make check` to find whatever a hosted run would. It did not:

- **The strict docs build** (`docs.yml`) had a `make` target that the gate did
  not run.
- **A stale `web/pnpm-lock.yaml`** fails the hosted install. Locally, `pnpm run`
  rewrites the file and carries on, so the gate passed.
- **Python 3.12** is tested only in the hosted matrix.

The second showed a wider gap. `make signoff` looked for a clean tree and read
`HEAD` before `make check`, never after. If the run rewrote a file, or someone
committed meanwhile, it posted green for a commit that nothing had checked.

## Decision

- **`make check` runs every check the workflows run.** `check-locks` comes
  first, before anything can rewrite a lockfile, and the strict docs build last.
- **A test compares the two.** `tests/unit/test_gate_parity.py` reads the
  workflows and the `Makefile`, and fails on a hosted command the gate doesn't
  reach. Steps that check nothing are on a short list, each with its reason.
- **Only a person starts a hosted run.** The same test fails if a workflow has
  any trigger but `workflow_dispatch`.
- **`make signoff` looks again after `make check`.** It posts nothing if the tree
  is no longer clean or `HEAD` has moved.
- **A hosted run is worth its cost only for what this Mac can't show:** Linux (file
  name case, paths, shell behaviour, memory limits), or a checkout with nothing
  left over in it. A toolchain change is the usual reason. An ordinary change that
  passed `make check` is not one.

Python 3.12 is not decided here yet. Issue #115 asks whether to drop it, test it
on request, or test it in the gate. This record stays Proposed until then.

## Alternatives considered

- **Rely on the commit hook for the lockfiles.** `uv-lock` runs there, but only
  for `uv.lock`, and only when a commit touches the files it watches.
- **Only look at the tree again after the run.** That catches a rewritten
  lockfile, but after minutes of checks, and only at sign-off. `check-locks`
  says so in a second, on every push.
- **Compare workflows and `Makefile` by review.** That is what ADR 0009 did, and
  the commands page went on saying that every hosted check was in the gate.
- **Run the hosted jobs locally in Linux containers.** It would cover Linux and a
  clean checkout too, but it is a second setup to maintain for runs that are rare.
  It can be looked at again if they stop being rare.

## Consequences

- The gate takes a few seconds longer.
- A new check in a workflow must also go in the `Makefile`, or `make check`
  fails. A new setup step must go on the test's list.
- The test reads commands, not actions: a check added as a `uses:` step would
  pass unseen.
- `make check` needs the network once after `web/pnpm-lock.yaml` changes: pnpm
  asks the registry about the packages in it, then remembers the answer.
- Faults that show only on Linux or in a clean checkout can reach `main`
  unnoticed. That was already so under ADR 0009.
