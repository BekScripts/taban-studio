# 0027. Builds run in the API process, one at a time, through the builder's command line

- Status: Accepted
- Date: 2026-12-30

## Context

Publishing (#48), preview links (#47), pre-publish checks (#53) and static
export (#54) all start from the same step: turn a saved site version into a
folder of static files, the same way every time. The builder that does it is
a plain Node program (ADR 0011) that validates the site file with Python
first; the API is Python. Task 4.1 (#46) makes building a service the API
runs for any saved version, and records each build.

The constraints:

- A build takes seconds to minutes. A request held that long ties up a
  connection, and breaks behind the proxies in front of the API on the home
  server (ADR 0023, 0024), which have their own time-outs.
- The machine is small. Heavy checks already run one at a time on the Mac,
  because two at once can use up its memory; a build is lighter, but two
  worktrees' APIs, or one API and a test run, could start builds together.
- Python is the authority on the site file (ADR 0007); the builder must not
  become a second one.
- The builder's output can quote the site file: a placeholder's note, a media
  id. The API's logs must never carry client content.
- There is one API process today (`uv run taban-studio`), and no queue,
  worker or job system anywhere in the stack.

## Decision

**The API process runs builds, in the background, one at a time on the
machine.**

- `POST /v1/sites/{site_id}/versions/{version_id}/builds` records the build
  (with its activity entry) and queues it, answering 202 at once; the caller
  reads `GET /v1/builds/{build_id}` until it has ended. The queue is an
  `asyncio.Queue` in the API process, at most 20 deep, worked by one task
  that `create_app`'s lifespan starts and cancels.
- Before each build, the worker takes an exclusive `flock` on one file,
  `BUILD_LOCK_PATH` (`~/.cache/taban-studio/build.lock` by default), so builds
  never overlap on the machine, whichever process asks. It is not the
  heavy-check lock: `make check` holds that one, and its tests run builds.
- At startup, before the worker starts, every build without a result is
  recorded as `interrupted`, and the work folders are cleared.

**Python runs the builder's command line as a subprocess**, behind the
`SiteBuilder` protocol (`NodeSiteBuilder` in `taban-api-clients`):

- in a work folder of its own, `<BUILD_DIR>/work/<build id>/`, holding the
  version's site file as `parse_site_file` read it, and the media it names,
  hard-linked from the media storage;
- with a fresh environment: only Node's and uv's folders on `PATH`, `HOME`,
  and a few settings, never the API's own environment and its secrets;
- in its own process group, so a time-out (SIGTERM, then SIGKILL) or a
  cancellation stops the Python step the builder starts too;
- with its JavaScript heap capped, and libvips and libuv held to two threads;
- reading a JSON report (`--report`) for the outcome and coded reasons,
  never its messages; its stdout and stderr go, capped at 64 KiB with the
  work folder's path hidden, into the build's record only.

A publish build with a placeholder is refused in Python before the builder
starts, listing every placeholder; the builder's own refusal stays as a
second guard. The builder's own Python validation step stays.

**Builds are records.** `builds` and `build_results` are append-only tables
(ADR 0022): a build's inputs when it is started, and its outcome, reasons,
log and output hash once, when it ends. Outputs are a cache: each is kept
while it is among its site's three newest succeeded outputs in its mode,
published, or under 14 days old, and the record outlives it.

**One API process per database.** The queue and the startup recovery assume
it: a second process's startup would record the first one's queued and
running builds as interrupted. `uv run taban-studio` passes uvicorn an app
object, which it can only run as one process.

## Alternatives considered

- **Build inside the request.** Simplest, but a request held for minutes
  fails behind the proxies, and gives the team app nothing to show while it
  waits. Refused.
- **A separate worker process or container, fed by a queue in the
  database.** Survives restarts and could run on its own memory limit, but
  adds a deployable, a polling loop and a job table before anything needs
  them. Bulk rebuilds (5.3) are when it would earn its place; the
  `SiteBuilder` protocol and the build records are what it would reuse.
- **A job library (Celery, RQ, arq).** Needs a broker (Redis) the stack does
  not have, for one kind of job. Refused.
- **Share the heavy-check lock.** It would make every build wait for a whole
  `make check`, and the build tests run inside `make check`, which holds it.
  Refused; the build lock is its own file.
- **Parse the builder's messages.** They are written for people and change;
  a refusal and a crash both exit 1. The builder writes a JSON report
  instead.
- **Cap memory with `RLIMIT_AS`.** macOS does not enforce it reliably, and V8
  reserves far more address space than it uses, so Node fails to start under
  it. The heap flag, the thread limits and, on the server, the container's
  memory limit cap it instead.
- **Call the builder as a long-running Node service.** Faster starts, but a
  second service to run, watch and secure, and a leak or crash would outlive
  one build. A process per build is cleaner.

## Consequences

- A restart interrupts the builds queued or running; they are recorded as
  `interrupted`, and the team starts them again. The queue holds 20; a full
  one answers 503 `build.busy`.
- The API needs Node 24, `web/node_modules` with dev dependencies (the JSX
  loader needs `typescript`), `uv` and the project's Python environment
  wherever it builds. The API image on the home server has none of these:
  building there is a follow-up once #31 is closed, choosing between Node in
  the API image and a builder container (which would need a trigger other
  than a subprocess), with a memory limit above the API's 512 MB and a
  `builds` volume on the same filesystem as the media.
- Running the API with several worker processes would corrupt build
  records' outcomes; it must stay one process per database.
- Output hashes are comparable on one platform: libvips on Linux may write
  different WebP bytes from macOS.
- A build's reasons and log can quote client content; they live in the
  database with the site file, and are shown only to the team.
