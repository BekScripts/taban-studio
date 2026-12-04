# 0003. Keep a TypeScript workspace in web/ alongside the Python app

- Status: Accepted
- Date: 2026-12-03

## Context

The repository starts from a template whose architecture page says a repository
builds exactly one deployable, and that a second one gets its own repository.

Solise Digitals needs more than a Python service. The roadmap (decisions D2 and
D7, made by Aziz on 2026-12-03) calls for:

- a Python back end: FastAPI, the site file models, AI generation, publishing;
- a team app in Next.js;
- a static site builder in Astro that turns a site file into a client's website;
- a section library of React components that both the team app's live preview
  and the builder render.

The site file is the contract between the two sides. Generation, editing, theme
switching and publishing all read and write it, so the Python models and the
TypeScript types must never disagree. A schema change that lands on one side but
not the other breaks either the preview or every published site.

## Decision

We will keep the front end in this repository, as one pnpm workspace in `web/`,
alongside the Python app at the root.

- The Python side keeps exactly one deployable: `src/solise_digitals`.
- `web/` holds the front-end apps (`apps/`), packages (`packages/`) and design
  mockups (`mockups/`), created as tasks need them (the `frontend-package`
  skill).
- The two sides share no source code. The only things that cross are generated
  files in `contracts/` (the site file JSON Schema and the API's OpenAPI spec)
  and the web packages generated from them. CI fails when they are stale.
- One `make check` runs every check on both sides, and CI runs the same command.

This departs from the template's one-deployable rule on purpose. The rule exists
so that nothing quietly grows a second lifecycle; here the second side is
planned, bounded by the generated contract, and gated by the same build.

## Alternatives considered

**A separate front-end repository.** This follows the template's rule. It loses
because every site file change would become two coordinated pull requests, and
the generated types would have to be published and versioned between repos.
That is heavy overhead at this stage, with one or two developers and a schema
that will change often through Phase 1.

**`backend/` and `frontend/` directories.** This was the roadmap's earlier plan,
and D7 replaced it. Moving Python out of the root breaks the template's
tooling, skills and CI, which all assume the Python app sits at the root, and
buys nothing the `web/` directory doesn't already give.

**A Python-only front end (server-rendered templates).** It avoids a second
language, but the section library has to render in both a live editor and a
static builder, and the Phase 6 visual editor (Puck) is React. Both are much
cheaper in the TypeScript ecosystem.

**A JavaScript monorepo tool (Turborepo, Nx).** These are not needed yet. A
pnpm workspace plus `make` covers one package. Revisit if web builds become
slow enough to need task caching.

## Consequences

- Setup and CI need two toolchains: uv for Python, Node and pnpm for the web
  side. `make setup` and `make check` hide that from day-to-day work, but a new
  machine needs both installed.
- CI filters by path: a Python change runs the Python jobs, a `web/` change the
  web job, a `Makefile` or workflow change both. `web/mockups/` triggers
  nothing.
- The web side will hold two apps (`studio`, `builder`), each with its own
  lifecycle. That is the accepted cost of this decision, and the reason a
  boundary rule exists at all: no shared source, only generated contracts.
- The contract freshness check does not exist yet. It arrives with task 1.1, and
  until then nothing crosses the line.
- Node is pinned to 24 because the corepack bundled with it is what runs the
  pinned pnpm. Corepack no longer ships with later Node releases, so moving off
  Node 24 means installing pnpm another way.
