---
type: explanation
title: Decisions
---

# Architecture decisions

Decisions that are expensive to reverse, with the alternatives that were
rejected and why. Records are numbered sequentially, never renumbered, and never
deleted — a decision that turned out wrong is superseded by a new record, not
edited away.

See the `adr` skill for when to write one and the format to use.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-use-uv-workspaces.md) | Use uv workspaces for shared packages | Accepted |
| [0003](0003-typescript-workspace-in-web.md) | Keep a TypeScript workspace in web/ alongside the Python app | Accepted |
| [0004](0004-package-layering.md) | Layer the four Python packages and enforce it with import-linter | Accepted |
| [0005](0005-platform-choices.md) | Platform: FastAPI, Supabase, the Claude API, Netlify, and a Pydantic site file | Accepted |
| [0006](0006-solise-package-prefix.md) | Prefix Python packages with solise- | Accepted; its prefix superseded by [0021](0021-rename-to-taban.md) |
| [0007](0007-site-file-format.md) | The site file format, version 1 | Accepted |
| [0008](0008-theme-tokens.md) | Theme tokens | Accepted |
| [0009](0009-local-gate.md) | Local git hooks as the gate, hosted CI on demand | Accepted; what `make check` covers, Python 3.12, and when a hosted run is worth it, superseded by [0031](0031-the-local-gate-covers-hosted-ci.md); hosted CI only on demand, by [0032](0032-hosted-ci-beside-the-local-gate.md) while the repository is public |
| [0010](0010-static-section-rendering.md) | Static section rendering, styled through theme properties | Accepted |
| [0011](0011-plain-node-static-builder.md) | A plain Node static builder, not Astro | Accepted |
| [0012](0012-self-hosted-fonts.md) | Self-hosted web fonts, with metric-matched fallbacks | Accepted |
| [0013](0013-scrim-for-the-cover-hero.md) | A scrim for the cover hero: one exception to the solid-panel rule | Accepted |
| [0014](0014-site-file-version-2.md) | Site file version 2: business kind and how it serves customers | Accepted |
| [0015](0015-hero-video-script.md) | A background video's pause button: the one script a site may carry | Accepted |
| [0016](0016-nothing-loads-before-a-tap.md) | Client pages load nothing from another host until the visitor taps | Accepted |
| [0017](0017-palettes.md) | Palettes: three colours, derived into each theme, curated per theme | Accepted |
| [0018](0018-api-authentication.md) | API sign-in: Supabase tokens checked against published keys, and a team list | Accepted; its team list (`TEAM_MEMBERS`) superseded by [0022](0022-data-model-and-database.md), and its https rule by [0023](0023-home-server-hosting.md) |
| [0019](0019-api-errors-and-generated-client.md) | API errors as problem details, and a client generated from the spec | Accepted |
| [0020](0020-team-app-sign-in-and-session.md) | The team app's sign-in and session: on the server, in httpOnly cookies | Accepted |
| [0021](0021-rename-to-taban.md) | Rename the project to Taban Studio, and the package prefix to taban- | Accepted |
| [0022](0022-data-model-and-database.md) | The data model: PostgreSQL 17, two roles, append-only history, and saves that name their base | Accepted; TLS to the database superseded by [0023](0023-home-server-hosting.md) |
| [0023](0023-home-server-hosting.md) | Hosting: one Compose project on the home server, reached only through Tailscale | Accepted; the team app's published port and Serve on the server superseded by [0024](0024-own-tailnet-machine.md) |
| [0024](0024-own-tailnet-machine.md) | The team app's own machine on the tailnet | Accepted |
| [0025](0025-intake-model.md) | The intake: a versioned document of facts, each known, not known or not applicable | Accepted |
| [0026](0026-server-action-forms.md) | Team app forms post to server actions, and answer only the app's own origin | Accepted |
| [0027](0027-builds-run-in-the-api-process.md) | Builds run in the API process, one at a time, through the builder's command line | Accepted |
| [0028](0028-site-preview-frame.md) | The site preview: a sandboxed frame with its own policy | Accepted |
| [0029](0029-generated-content-forms.md) | Content forms are generated from the site file's schema | Accepted |
| [0030](0030-publishing-records-and-reconcile.md) | A publish asks the host once, and an unclear answer stays unknown until a person settles it | Accepted |
| [0031](0031-the-local-gate-covers-hosted-ci.md) | The local gate covers every hosted check, and a hosted run is a rare backstop | Accepted; who starts a hosted run, and when, superseded by [0032](0032-hosted-ci-beside-the-local-gate.md) while the repository is public |
| [0032](0032-hosted-ci-beside-the-local-gate.md) | Hosted CI runs beside the local gate while the repository is public | Accepted, for as long as the repository is public |
| [0033](0033-preview-links-as-draft-deploys.md) | A preview link is a draft deploy on the client's own hosting site, and it is not private | Accepted |
