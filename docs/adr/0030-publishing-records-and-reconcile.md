# 0030. A publish asks the host once, and an unclear answer stays unknown until a person settles it

- Status: Accepted
- Date: 2026-12-31
- Decided in the plan review of task 4.3b (issue #116)

## Context

Publishing makes a client's real website change. It goes through a host's API
over the network (Netlify, ADR 0005), and a request there can fail in a way
that doesn't say whether it was carried out: a time-out after the upload, a
rate limit while reading the deploy just made, a process that stops halfway.

Two mistakes are possible then. Calling it failed and sending it again can put
two deploys on one site, in either order, or make a second hosting site.
Calling it live tells the team, and then the client, something nobody checked.

This task (#116) builds the records, the workflow and the routes against a
host in memory. Task 4.3 (#48) wires in the real one. Until then nothing can
be published, and the routes answer 503.

The constraints:

- One API process per database, with its queue in memory (ADR 0027).
- A host's API gives no idempotency key, so a repeated request is a new one.
- The records have to say, years later, what was published, when, and by whom.

## Decision

**We will ask the host once per publish, record `failed` or `ready` only with
proof, and record everything else as `unknown`, which blocks the client's next
publish until a team member settles it.**

- **Proof of failure** is one of three things: the host says the deploy
  failed; the target says it is certain nothing changed (`nothing_changed`);
  or the host was never asked, because the build's output is gone or altered.
  The kind of error is never proof.
- **Proof of being live** is an answer about this hosting site and this
  deploy, not a draft, in state `ready`. For a rollback the host must also say
  that the deploy is the live one (`live` is true): the deploy was `ready` long
  before, so `ready` alone says nothing. One function decides this for the
  first answer and for every later one.
- **The record is the lock.** Starting a publish locks the site's row, then the
  client's, and is refused while any publish of the client's is unsettled. The
  lock therefore survives a crash, and no transaction is open while the host
  works.
- **Reconciling only reads.** It asks the host about the deploy, and settles
  the publish if the answer proves something. If it can't, a team member who
  has checked the host may accept that it stays unknown (`accept_unknown`,
  never the default). It is recorded in their name, and the publish still
  shows as `unknown`.
- **Two things can't be accepted:** a deploy the host is still working on, and
  a publish that may have created a hosting site nobody knows the id of. The
  second stays blocked until #48 can look a hosting site up by the name, which
  is recorded before the host is asked.
- **Only writing the result is retried**, three times. If that fails too, the
  publish stays `pending`, and the next start records it as interrupted, and
  so unknown.
- **One hosting site per client on a host.** It serves the site published
  first; another site of the client is refused.
- **Four append-only tables** (`hosting_sites`, `publishes`,
  `publish_results`, `publish_settlements`), so that how a publish ended and
  how that was later settled are both kept. The app role can only read and add,
  and triggers refuse the owner too.
- **The host is an argument of `create_app`**, not a setting, so no
  configuration can switch publishing on or put a fake in its place.

Three optional facts were added to the `PublishTarget` protocol for this:
`SiteDeploy.live`, `PublishTargetError.deploy_id` and
`PublishTargetError.nothing_changed`. A target that doesn't set them, as the
Netlify client doesn't yet, gives `unknown` more often, never a wrong answer.

## Alternatives considered

- **Try again when the error looks temporary.** This is right for a read. For a
  deploy, the errors that look temporary are the ones that come after it may
  have landed.
- **Settle unknown publishes on a timer.** It would settle some without anyone
  looking. It would also put a second caller beside the worker, and the cases
  it can't settle would still need a person. It can be added later, since a
  reconcile only reads.
- **One row per publish, updated as it goes.** Simpler to read, but the history
  could then be rewritten, and an accepted unknown would look like any other.
- **A database lock held during the deploy.** It would hold a connection and a
  transaction open for minutes, and vanish with the process, which is when it
  matters most.
- **A partial unique index as the lock.** "Unsettled" spans three tables, and
  append-only rows can't carry a flag that is later cleared.

## Consequences

- A client can be held up by an unclear answer until somebody looks. That is
  the intended cost.
- #48 has to set the three optional facts, and add the lookup by hosting name.
  Until it does, a rollback on Netlify could never be recorded as `ready`.
- Publishes wait for each other across clients, 20 at most. For a team this
  size that is enough.
- Whether a client's second site may take over from the first is open. Today
  it is refused, which can be loosened without changing a record.
- **Migration `0004` can't be undone.** It only adds, so an upgrade keeps every
  row, but an API from before it refuses to start on the newer database. Going
  back needs the backup taken just before the update (`make server-restore`),
  and loses whatever was saved since. The steps are in
  [Run it on the home server](../how-to/run-on-the-home-server.md#if-an-update-breaks-something).
