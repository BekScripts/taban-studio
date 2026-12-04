# 0005. Platform: FastAPI, Supabase, the Claude API, Netlify, and a Pydantic site file

- Status: Accepted
- Date: 2026-12-03

## Context

Before any product code, the project needs a fixed platform: the web framework,
where data, logins and files live, which AI provider is used and from where,
where client sites are hosted, and which language defines the site file. Each of
these is expensive to change once code and client sites depend on it.

These were product decisions, made by Aziz on 2026-12-03 and recorded in the
roadmap as D2 to D5. This record keeps them next to the code, with the
constraints that drove them. Where the roadmap records the alternatives weighed
(hosting), they are quoted. Elsewhere, the alternatives below are the obvious
candidates and the reasons they lose under this project's constraints. They are
not a transcript of a discussion that happened.

## Decision

- **FastAPI** for the back end (D2): typed routes on Pydantic, an OpenAPI spec
  generated from the code, and async support for long AI and publishing calls.
- **Supabase** for the database, team login and file storage (D3): one managed
  service, Postgres underneath, accounts created by an admin.
- **The Claude API** as the AI provider (D4), **called only from Python**. The
  front end never holds an AI key and never calls the model directly.
- **Netlify Pro** to host client sites (D5), one Netlify site per client, behind a
  `publish-target` abstraction so another host can be added later.
- **The site file is defined in Pydantic** in `solise-domain`. JSON Schema is
  exported to `contracts/`, and TypeScript types are generated from it into
  `web/packages/site-types`.

## Alternatives considered

**Django or Flask instead of FastAPI.** Django's ORM, admin and templates
overlap with what Supabase and the Next.js app provide. Flask lacks the typed
request models and the generated OpenAPI spec that the generated web API client
depends on.

**Self-managed Postgres plus a separate auth service and object store.** This
means three services to run and secure instead of one, for a small internal
team.

**Calling the AI model from the front end.** It would expose the API key to the
browser, and split the generation pipeline (validation, repair, honesty rules)
across two languages.

**Other hosts for client sites.** The roadmap compares these at about 2 GB of
bandwidth, 40,000 requests and 2 publishes per site per month:

- **AWS Amplify:** about half Netlify's cost, but more build work. It is named
  as the likely second target in Phase 7.
- **Azure Static Web Apps:** about $9 per site per month.
- **Hostinger:** about $17 a month flat after the intro term, but shared hosting
  on a 48-month prepay.

Netlify Pro comes to about $20 a month for up to roughly 38 clients, about $30
at 50, and about $60 at 100.

**Defining the site file in TypeScript (for example Zod) and generating Python
from it.** The back end is the side that validates AI output, migrates stored
versions and enforces the honesty rules, so the source of truth belongs there.
Python-from-TypeScript generation is also less mature than the reverse.

## Consequences

- Phases 2, 3 and 4 each need an account before they start: Supabase, the Claude
  API, and Netlify Pro.
- Supabase is the one hard external dependency for data and login. The
  repository protocols in `solise-domain` keep it out of the core, so a move
  would replace `solise-data-access` rather than rewrite the rules.
- All AI cost and latency sits in the back end, where task 3.7 measures it.
- A Netlify deploy costs credits, so bulk rebuilds (task 5.3) carry a visible
  cost that the app must show before running.
- Every change to the site file starts in Python and is regenerated for the web
  side. That keeps the two from drifting, at the cost of a generate step in
  every schema change (the `site-schema-change` skill, from task 1.1).
