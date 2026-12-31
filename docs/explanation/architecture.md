---
type: explanation
title: Architecture
---

# Architecture

Taban Studio turns a client's intake material into a structured **site
file**, lets the team shape it, and publishes it as a static website. Every part
of the system reads or writes that one file. The AI never writes per-client
website code, so a theme switch, a layout change and a regeneration are all
edits to data, and every client site is rendered by the same section library.

## Two sides, one repository

```
 Python: repo root, uv workspace           TypeScript: web/, pnpm workspace
┌──────────────────────────────────┐      ┌──────────────────────────────────┐
│ src/taban_studio     FastAPI app │      │ apps/studio     team app         │
│ packages/taban-*     four layers │      │ apps/builder    static builder   │
└────────────────┬─────────────────┘      │ packages/*      sections, types  │
                 │ exports                └────────────────▲─────────────────┘
                 ▼                                         │ generated from
   contracts/  site file JSON Schema, OpenAPI spec ────────┘
```

The back end owns the site file format, persistence, AI calls and publishing.
The front end owns everything that draws a page. The two share no source code:
the only things that cross are generated files in `contracts/` and the web
packages generated from them (`site-types`, `api-client`). A change to the site
file is made in Python and regenerated, so the two sides cannot drift silently.

The template this repo started from allows one deployable per repository. This
repo keeps one Python deployable and adds a front-end workspace beside it, on
purpose; [ADR 0003](../adr/0003-typescript-workspace-in-web.md) records why.

Most of the tree is created by later tasks, and nothing is created ahead of
need. Today the Python side has the app and four empty packages, and `web/` has
`packages/sections` and `mockups/`.

## Python: four layers

```
                taban_studio                 routes, auth, wiring (thin)
                       │
                       ▼
                taban_services               use cases: generate, media, publish
                 │           │
                 ▼           ▼
   taban_data_access    taban_api_clients    database and storage / Claude API, Netlify
                 │           │               (siblings: never import each other)
                 ▼           ▼
                 taban_domain                site file models, rules, interfaces; no I/O
```

Imports point down only. The innermost package, `taban_domain`, depends on
nothing in the repo; it declares the interfaces it needs (a repository protocol,
for example) and the outer packages implement them. That keeps the rules
testable without a database or network, and makes the storage and hosting
providers replaceable.

[import-linter](../adr/0004-package-layering.md) enforces the layers in
`make check`. A wrong-direction import fails the build rather than waiting for a
reviewer to notice it.

Packages carry a `taban-` prefix because every bare name was already taken on
PyPI ([ADR 0006](../adr/0006-solise-package-prefix.md), with the prefix
changed by [ADR 0021](../adr/0021-rename-to-taban.md)).

## TypeScript: one workspace

`web/` is a single pnpm workspace with a strict shared `tsconfig`, ESLint,
Prettier and Vitest. Apps (`apps/`) are the things that run or build; packages
(`packages/`) are what they import. `mockups/` sits outside the workspace. It
holds design work that is never shipped, never imported and never checked. The
`frontend-package` skill has the rules.

## One gate

`make check` runs every check on both sides. The git hooks make it the gate:
the commit hook runs the fast checks on staged files, the push hook runs
`make check`, and `make signoff` posts the result to the pull request as a
`local/make-check` status. While the repository is public, GitHub Actions runs
the same checks on Linux, on the owner's pull requests and on `main`, for
comparison only ([ADR 0032](../adr/0032-hosted-ci-beside-the-local-gate.md)). Both use
Python 3.13 only.
A check that cannot run locally through `make` does not belong in CI, and a test
holds the two together ([ADR 0031](../adr/0031-the-local-gate-covers-hosted-ci.md)).

## Boundaries that matter

- **Configuration has one door.** `src/taban_studio/config.py` is the only
  reader of the environment; everything else receives a `Settings` object.
- **A package's public API is its entry point.** That is `__init__.py` in
  Python and `src/index.ts` on the web. Reaching into a submodule from outside
  is a bug.
- **Entry points stay thin.** `__main__.py` builds the app from settings and
  starts the server; the app factory only mounts routers.
- **The AI is called only from Python**, and never writes code: its output is a
  site file, validated against the schema
  ([ADR 0005](../adr/0005-platform-choices.md)).

## Decisions

Significant, hard-to-reverse choices are recorded in [ADRs](../adr/index.md).
