---
type: reference
title: Builds
---

# Builds

A build turns one saved site version into a folder of static files, with the
builder in `web/apps/builder` ([ADR 0011](../adr/0011-plain-node-static-builder.md)).
`BuildService` in `taban-services` runs it, and the API's build routes start and read
it ([API](api.md#builds)). How builds run is recorded in
[ADR 0027](../adr/0027-builds-run-in-the-api-process.md).

## Modes

| Mode | [Pre-publish checks](pre-publish-checks.md) | Placeholders | A missing media file | `robots.txt`, `sitemap.xml` | `base_url` |
| --- | --- | --- | --- | --- | --- |
| `publish` | any problem refuses it, listing every one; the site file's before the builder starts | refused, before the builder starts, listing every one | refused (`media.missing`) | allows crawlers; sitemap written | needed: exactly an `https://` origin ([The publish address](#the-publish-address)) |
| `preview` | each problem listed as a note, code prefixed `check.` | shown as "Needs: …" badges | drawn as a stand-in (`media.stand_in`) | tells crawlers to stay out; no sitemap | optional; `http` or `https`, with a host and no credentials, query or fragment |

A build for a [preview link](previews.md#what-a-links-build-holds) is a
`preview` build, recorded with `preview_link` true, that also has the preview
banner, the robots meta tag and a `_headers` file, and shows the same words for
every placeholder. Only the preview routes start one.

A stand-in image is a flat grey picture of the image's shape; a stand-in
video is a one-second grey clip, so its poster still shows; missing captions
are left out.

## The publish address

A publish build's `base_url` must equal its own `https` origin, with or
without one closing `/`. Nothing is tidied: an address that would have to be
changed to match is refused.

| | Accepted | Refused |
| --- | --- | --- |
| Scheme | `https://` | any other, or one in capitals |
| After the host | nothing, or one `/` | a path, a query or a fragment, even an empty `?` or `#` |
| Credentials | none | a user name or password, even a bare `@` |
| Port | none, or any but 443, written plainly (`:8443`) | `:443`, an empty port, a leading zero |
| Name | lower case; `localhost`, underscores and a trailing dot | capitals, non-ASCII letters, percent-encoding, spaces, and an international name in punycode: any part of the name that starts with `xn--`, in any case (the builder; the API accepts a valid one) |
| IP address | in its shortest form: `127.0.0.1`, `[2001:db8::1]` | any other form, such as `127.1` or `[2001:DB8::1]` |

Only the form is checked, not whether the domain is real.

The API checks it when the build is started (422 `request.invalid`, never
repeating the address), and the builder checks it again (`arguments`). The
builder's rule is the reference. Both are tested against
`fixtures/publish-addresses.json`.

They differ only on punycode names, and only one way: the API accepts a valid
`xn--` name, and the builder refuses every one. So no site is published at an
international name, `xn--bmb03y.example` included. The builder decides this from
the text, before it parses the address, because which of these names a URL
parser accepts depends on its version. The file's `known_differences` hold
examples. Only publish builds refuse these names: a preview is never published.

A stored build's address is not checked again when it is read, so a build
recorded under an older rule still loads.

## Statuses

| `status` | Means |
| --- | --- |
| `queued` | recorded and waiting its turn |
| `running` | this API is building it |
| `succeeded` | the output folder is written and kept; `output` has its hash |
| `refused` | the site is not ready to publish: see `reasons` |
| `failed` | see `failure` and `reasons` |

## Failures

| `failure` | Means |
| --- | --- |
| `builder_error` | the builder stopped on its input: an invalid site file, a media file that is not what the site file says, or a storage key that does not name a file inside the media storage |
| `builder_crashed` | the builder failed in a way it did not expect, or left no report |
| `timed_out` | the build ran past `BUILD_TIMEOUT_SECONDS` and was stopped |
| `interrupted` | the API stopped while the build was queued or running |
| `output_error` | the build finished, but its output could not be kept |
| `internal` | the build service failed: a bug. The reason's message names the error |

## Reasons

Each reason has a `code`, a `message`, and where known a `location` in the
site file and a `media` id.

| `code` | From | Means |
| --- | --- | --- |
| `placeholder` | Python, then the builder | a placeholder in a publish build |
| `content.filler`, `media.alt`, `intake.missing`, `intake.mismatch`, `form.no_submission` | Python | a [pre-publish check](pre-publish-checks.md) failed in a publish build |
| `link.broken` | builder | an address on a page leads nowhere a published site may link to, in a publish build |
| `check.<code>` | Python, or the builder | a preview's note: a pre-publish problem that would refuse a publish build |
| `media.missing` | builder | a media file the pages use is not in the media storage |
| `media.stand_in` | builder | a preview drew a stand-in for a missing media file |
| `media.invalid` | builder | a media file is the wrong kind or shape, unreadable, over its budget, a video with no extension, or captions that are not WebVTT |
| `media.unsafe_key` | Python, then the builder | a storage key leads through a link, to something other than a file, or out of the media storage |
| `site_file.invalid` | builder | the builder's Python step refused the site file. The message is the parser's own, and holds nothing `uv` printed. Known limit: if the Python step itself crashes, its traceback is the message |
| `environment` | builder | something the builder needs is missing or failed: `uv` or a font file is missing, or the Python step could not start, was killed, ended without an exit code, printed more than the builder accepts (64 MiB of site file, 1 MiB of message), or failed without the parser saying why. For the Python step the message is a fixed one; what `uv` printed is in the log |
| `arguments`, `build` | builder | the builder was run wrongly, or could not read the site file; or anything else the person running it can fix |
| `interrupted` | the API | the API stopped before the build ended |
| `internal` | the API | the build service failed |
| `output` | the API | the output could not be kept |

## Records

A build is two rows, both append-only ([Database](database.md)): `builds`,
written when it is started, with one `site_version.build_started` activity
entry in the same transaction (a preview link's build shares the preview's
entry); and `build_results`, written once when it
ends. A build's record keeps every input (`version_id`, `mode`, `base_url`,
`year`), so it can be built again, and its output's hash, so the rebuild can
be compared.

The output hash is the SHA-256 of one line per file, sorted by path:
`<path>`, a NUL character, the file's SHA-256 in hex, and a newline. Two
outputs have the same hash exactly when their files are byte-identical. The
same version and inputs give the same hash on the same platform; WebP files
from another platform's libvips may differ.

## Running the builder

| | |
| --- | --- |
| Command | `node --max-old-space-size=<BUILD_NODE_HEAP_MB> --import @taban/sections/jsx-loader src/cli.ts --site … --media … --out … --year … --report … [--base-url …] [--preview --stand-ins [--preview-link]]`, in `BUILDER_DIR` |
| Work folder | `<BUILD_DIR>/work/<build id>/`: `site.json` (the version's site file after `parse_site_file`; for a preview link, with every placeholder's note replaced), `media/` (the files the site file names, hard-linked where possible), `out/`, `report.json`. Removed after every build, and at startup |
| Environment | `PATH` with only Node's and uv's folders, `HOME`, `LANG=C.UTF-8`, `TZ=UTC`, `NO_COLOR=1`, `VIPS_CONCURRENCY=2`, `UV_THREADPOOL_SIZE=2`. Nothing else from the API's environment |
| Time limit | `BUILD_TIMEOUT_SECONDS`; then SIGTERM to the builder's process group, SIGKILL 5 seconds later. A cancelled build gets SIGKILL at once. The Python step that checks the site file has a process group of its own, which kills itself as soon as the builder ends, however it ends. After each signal the API waits at most 5 seconds for the builder's output to end: then everything it started has ended |
| Memory | the JavaScript heap is capped by `BUILD_NODE_HEAP_MB`; image work is limited to two threads |
| One at a time | an exclusive `flock` on `BUILD_LOCK_PATH`, shared by every API on the machine; at most 20 builds wait in one API's queue |
| Log | `checked against intake version <id>` first, when the site was checked against an intake; then stdout and stderr, each line marked `out` or `err` (what `uv` prints while the site file is checked is there, as `err`), at most 65,536 characters (head and tail kept), with the work folder shown as `<work>` |
| Report | `--report` JSON: `outcome` (`built`, `refused`, `invalid`, `error`), `reasons` (for a finished preview, its broken links), `stand_ins`, `files` |

**Limits.** Three things can outlive a stopped build, and none changes how it
is recorded: a process stuck inside the kernel, which ends only when the
kernel lets it; what the Python step runs, if someone outside kills the shell
that leads its process group; and a process that leaves that group, which
nothing the builder runs does. The API stops waiting for them after the 5
seconds above. Windows is not supported: this needs process groups and
`/bin/sh`.

The log and the reasons can quote the site file. They are stored with the
build and shown to the team, and never written to the API's logs, which
carry ids, the outcome, the exit code, the duration and the output's size.

## Outputs

A succeeded build's output is moved to `<BUILD_DIR>/outputs/<build id>/`.
It is kept while it is:

- one of its site's 3 newest succeeded outputs in its mode;
- published, unless that publish is proven to have failed ([Publishing](publishing.md)); or
- under 14 days old.

Any other output is deleted at startup and after each build. The records are
never deleted: an output can be built again from its record. `output.kept`
says whether the folder is still there.

## Media

Until uploads (#34), storage keys are read from `MEDIA_DIR`. Only a regular
file inside it is copied: a key that passes through a link (even one leading
back inside), names a folder, or resolves outside it fails the build with
`media.unsafe_key` before the builder starts. With no `MEDIA_DIR`, no media
file exists.
