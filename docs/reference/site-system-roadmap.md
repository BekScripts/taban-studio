---
type: reference
title: Roadmap
---

# Taban Studio — roadmap (v0.6)

**Created:** 2026-12-03 · **Owner:** Aziz · **Status:** Phase 0 started. Repo `BekScripts/taban-studio` initialised by Aziz from `python-template`. Task 0.1 brief (v0.5) issued, waiting on the coding agent's report.

The internal site-generation tool, previously called "Studio". Repo and app: `taban-studio`. This is a separate project from the public Taban Digital website, with its own repo and its own brief. The public site's brief (`claude/CLAUDE.md`) does not apply here.

**The task list is now [GitHub issues](https://github.com/BekScripts/taban-studio/issues)** (D36, 2026-12-29), one milestone per phase. This page keeps the phases, the reasons and the decisions.

Related docs: `claude/studio-brief.md` (the coding agent's brief) · `claude/python-template-review.md` (review of the template this repo starts from).

---

## 1. What we are building

An internal tool used only by the Taban Digital team. When we land a client, we enter their details, photos, videos and reference material, the system generates a complete website, we adjust it (often with the client beside us), and we publish it to the client's domain.

**In scope**
- AI generation of a full site from intake material
- Instant theme switching and per-section layout switching
- Reordering, adding, removing and editing sections
- Plain-language change requests ("make the hero darker, add a booking button")
- One-click publish, private preview links for client review
- Drag-and-drop editing (later phase)

**Out of scope**
- Client logins or any client access to the tool
- Billing, subscriptions, self-serve signup
- Free-form pixel-level canvas editing
- E-commerce stores, web apps, custom back ends for clients
- Client email. Clients keep their own email; Taban Digital does not provide or manage it (D11)

**The rule everything depends on:** the AI never writes raw website code per client. It produces a structured **site file** (business facts, pages, ordered sections, theme, media). The section library renders that file. Generation, theme switching, editing and publishing all read and write the same file.

---

## 2. Architecture

One repo, built from Aziz's `python-template`. The Python back end sits at the root; the front end lives in `web/`. The two share no source code.

```
taban-studio/
├── AGENTS.md  CLAUDE.md  README.md  Makefile  pyproject.toml  uv.lock
├── .agents/skills/               every skill, one copy
├── docs/                         mkdocs site, plus adr/
├── contracts/                    GENERATED: site file JSON Schema, API OpenAPI spec
│
├── src/taban_studio/             the back end deployable: FastAPI app. Thin.
├── tests/
├── packages/
│   ├── taban-domain/             site file format, business rules, interfaces. No I/O.
│   ├── taban-data-access/        database repositories, migrations, file storage
│   ├── taban-api-clients/        Claude API, Netlify
│   └── taban-services/           generation, media, build and publish workflows
│
└── web/                          the front end. One pnpm workspace.
    ├── apps/
    │   ├── studio/               the team app (Next.js)
    │   └── builder/              site file to static site (Astro)
    ├── packages/
    │   ├── sections/             section components and themes
    │   ├── services/             front-end services: API calls, data fetching, state
    │   ├── site-types/           GENERATED from contracts/
    │   └── api-client/           GENERATED from contracts/
    └── mockups/                  design mockups and prototypes, not shipped
```

**Principles**
- **Four Python packages, fixed layers.** `taban_studio` → `taban-services` → `taban-data-access` and `taban-api-clients` (independent siblings) → `taban-domain`. Enforced by `import-linter` from task 0.1.
- **Nothing is created ahead of need.** Web apps and packages are created by the task that first needs them. New Python packages only when a brief says so.
- **One line between the sides.** Only generated files in `contracts/` cross from back end to front end. `make check` fails if they are stale, so the push hook refuses the push.
- **Skills grow with the repo.** A task that introduces a new kind of thing ships the skill for adding the next one.
- **One gate.** `make check` runs every check on both sides. The push hook and `make signoff` run it; GitHub Actions runs the same checks only when started by hand (ADR 0009).

**Stack**
- **Back end:** Python with FastAPI and Pydantic; uv, ruff, mypy strict, pytest, structlog, import-linter
- **Front end:** TypeScript, pnpm workspace; React sections styled with Tailwind and theme tokens; Next.js for the team app; Astro for published sites
- **Data, team login, file storage:** Supabase
- **AI:** Claude API, called only from the back end
- **Hosting for client sites:** Netlify Pro, one site per client. Publishing sits behind the `publish-target` skill so another host can be added later
- **Media:** Pillow for images, ffmpeg for video
- **CI:** local git hooks and `make signoff` are the gate; GitHub Actions only when started by hand (ADR 0009)

**Hosting cost estimate (2026-12-03).** Assumes a typical client site uses about 2 GB of bandwidth, 40,000 requests and 2 publishes a month. Netlify Pro: about $20 a month for up to roughly 38 clients, about $30 at 50 and about $60 at 100. Each production deploy costs 15 credits, so a bulk rebuild of 100 sites (task 5.3) costs about $10. Compared against AWS Amplify (about half the cost, more build work), Azure Static Web Apps (about $9 per site per month) and Hostinger (flat about $17 a month after the intro term, shared hosting, 48-month prepay).

---

## 3. How we work

**Roles**
- **Orchestrator (this Claude Project):** owns this roadmap, writes one GitHub issue per task, labels it `ready` when it can start, reviews plans and reports, records decisions.
- **Coding agent (VS Code):** works exactly one `ready` issue at a time, in its own git worktree. Makes no product decisions. If something is unclear or blocked, it stops and lists the question.
- **Aziz:** makes product decisions, relays links to issues and PRs, reviews and merges PRs.

**Rules**
- One issue per session, then stop. Never two issues in progress in the same area.
- Never commit to `main`. Branch per issue: `<type>/<issue>-short-name`. Conventional Commits. Open a PR that closes the issue. Aziz merges.
- The repo's skills are the required procedure. If a task matches a skill, the agent follows it.
- Every task ships with tests or a written check for its "done when" line, and `make check` passes.
- No secrets in the repo. Settings go through the typed settings module and `.env.example`.
- Report format after every task, in the PR's description: **Task / Done / Decisions I made / Versions installed / Questions or blockers / How to verify / Next**.

**Briefs:** the standing brief lives in the repo as `AGENTS.md`. Each task's brief is the text of its GitHub issue. [Work an issue](../how-to/work-an-issue.md) has the steps.

**Task sizes:** S = one session, M = one to two sessions, L = split into smaller issues by the orchestrator before starting.

**Status key**, for the list below as it stood when issues took over: `[ ]` not started · `[~]` brief issued or in progress · `[x]` merged

---

## 4. Phases and tasks

**This list is no longer updated.** The tasks, and what is open, in progress or done, are in [GitHub issues](https://github.com/BekScripts/taban-studio/issues), under each phase's [milestone](https://github.com/BekScripts/taban-studio/milestones). The boxes below show where things stood on 2026-12-29; a task's text here is the starting point for its issue, and the issue wins.

### Phase 0 — Foundations
*Goal: a healthy two-language repo that the coding agent can work in.*

- [x] **0.0 Initialise the template** (Aziz, 2026-12-03). `init-project` run, four packages created, pushed to `main`.
- [x] **0.1 Finish the scaffold** (M). Brief v0.5 issued 2026-12-03. FastAPI app with `/health`; packages renamed with the `solise-` prefix; package boundaries written and enforced by `import-linter`; `web/` pnpm workspace with `mockups/`; one root `make check`; CI for both sides (run only by hand since task 0.3); proprietary licence, no Atlassian, no release workflow; ADRs 0003 to 0006. **Skill shipped:** `frontend-package`. Done when: a fresh clone reaches a passing `make setup && make check` from the README alone, CI was green, and a deliberate bad import fails the build.
- [x] **0.2 Setup verification and conventions** (S). A clean-machine pass over the README; fix anything the 0.1 report flagged; contributing note for the second developer. Done when: the second developer sets up the repo without asking a question.
- [x] **0.3 Local gate instead of hosted CI** (S). Brief v0.9 issued 2026-12-06. `make setup` installs a commit hook (fast checks on staged files, including `gitleaks`) and a push hook (`make check`); `make signoff` posts a `local/make-check` status to the pull request; both workflows run only by hand; ADR 0009. Done when: a bad commit and a bad push are refused, and the pull request shows `local/make-check` green with no Actions run.
- [x] **0.4 Finish the local-gate switch** (S). Brief v0.10 issued 2026-12-11. Skills and roadmap no longer describe CI as automatic; the slow push-hook and `make signoff` runs diagnosed (report only). Done when: the wording search finds nothing outside `docs/adr/`, the report gives timings and a likely cause, and the pull request shows `local/make-check` green with no Actions run.

### Phase 1 — Site file and section library
*Goal: a hand-written site file renders as a complete, fast website. No AI yet.*
*Milestone M1: "file in, site out".*
*Status: done with task 1.10 (2026-12-18). Milestone M1 reached.*

- [x] **1.1 Site file schema v1** (M). In `taban-domain`: Pydantic models for business facts, contact, hours, service area, pages, ordered sections with a layout choice each, theme, media references, SEO fields, call-to-action type. Versioned. Exports JSON Schema to `contracts/`; generates `web/packages/site-types`; a `make check` step (`check-contracts`) that fails when generated files are stale. **Skill shipped:** `site-schema-change`. Done when: valid and invalid sample files are covered by tests on both sides.
- [x] **1.2 Theme system** (M). Tokens for color, type, spacing, corner style, button style. Three starter themes. Contrast checked automatically. **Skill shipped:** `site-theme`. Done when: switching theme changes every section with no per-section code.
- [x] **1.3 Section library v1** (L). In `web/packages/sections`: header, hero, services, about, reviews, gallery, service area and hours, call-to-action band, quote form, booking, FAQ, footer. Two layouts each to start. Mobile first, accessible. Designs may start as `web/mockups/`. **Skill shipped:** `site-section`. Done when: every section renders in every theme at phone and desktop widths.
    - [x] **1.3a Section library foundation** (M). Brief v0.11 issued 2026-12-11. `renderPage` to static HTML with no client JavaScript; Tailwind v4 mapped onto the theme's custom properties, CSS built per page; the header, navigation and footer; the shared building blocks; placeholders as badges in preview and refused in publish; `make sections-preview`; ADR 0010. **Skill shipped:** `site-section`. Done when: every sample page passes axe-core with no violations in every theme and mode.
    - [x] **1.3b First five sections.** `hero`, `services`, `about`, `cta_band`, `service_area_hours`, two layouts each.
    - [x] **1.3c Last five sections.** `reviews`, `gallery`, `quote_form`, `booking`, `faq`, two layouts each.
- [x] **1.4 Static builder** (M). Creates `web/apps/builder`: site file to a static site folder with optimized images, per-page titles, sitemap, robots. Runs from one command so the back end can call it. Done when: a fixture site scores at least 95 mobile performance and 100 accessibility in Lighthouse.
- [x] **1.5 Fixture sites** (S). Three fictional businesses (plumber, salon, lawn care) as site files, used as test data from here on. Done when: all three build cleanly.
- [x] **1.6 Section catalog** (S). A page showing every section, layout and theme combination, for design review. Done when: Aziz can review the whole library on a phone.
- [x] **1.7 Design quality pass** (L). Generated sites must look as clean, modern and professional as GoDaddy, Wix and Squarespace output, while keeping Lighthouse at 95+ performance and 100 accessibility with no client JavaScript.
    - [x] **1.7a Typography and polish.** Self-hosted fonts per theme, fluid type scale, spacing, card depth, filled primary buttons, icons.
    - [x] **1.7b Layout polish.** Three-column grids, alternating section backgrounds, no dead space on desktop, a sticky action bar on phones, a sticky header on desktop.
    - [x] **1.7c New pieces.** A full-width photo hero layout, a highlights strip, an optional icon per service (schema additions).
    - [x] **1.7d More range.** More themes and a third layout for the most-used sections.
- [x] **1.8 Every kind of local business** (M). The site file and section library describe businesses customers visit as well as ones that travel to them.
    - [x] **1.8a Business kind, location and price list.** `business.kind` and `serves` (site file version 2, ADR 0014), an order action, action labels by kind, `location` and `price_list` sections, and a restaurant fixture.
    - [x] **1.8b Team and a nail salon.** A team section and a nail salon fixture.
- [x] **1.9 Video and motion** (M). A `video` section (a file, or a YouTube or Vimeo link that loads nothing until followed), captions on every video, a background video in the cover hero with its pause button (ADR 0015), CSS scroll motion per site (`theme.motion`), and size budgets for video and images.
- [x] **1.10 Book with a person, and nothing loads before a tap** (S). A booking link per team member ("Book with <first name>" where customers book a person), a booking embed that asks the provider for nothing until the visitor taps (ADR 0016), and video links from YouTube Shorts, unlisted Vimeo, Instagram and TikTok.
- [~] **1.11 Memorable sites** (M). Craft from design references, every piece a reviewed building block the site file switches on.
    - [x] **1.11a CSS-only effects, palettes and the editorial theme.** Twelve palettes curated per theme (ADR 0017), the poster-style `editorial` theme, an image reveal, carousel depth, a team fan-out and a `before_after` section with a scroll wipe, all CSS only; and a barber fixture.
    - [ ] **1.11b A drag slider for before and after.** Only if D27 (script for the slider) is approved.

### Phase 2 — Back end and team app
*Goal: the team can create a client, fill in details, and shape the site by hand with live preview.*
*Milestone M2: "build a site without touching code".*
*Needs before starting: a Supabase project (Aziz creates the account).*

- [x] **2.1 API shell** (M). Consistent error format, auth check on every route, OpenAPI spec exported to `contracts/`, generated `web/packages/api-client`. **Skill shipped:** `api-endpoint`. Done when: the team app can call a protected test route and an unauthenticated call is rejected.
- [x] **2.2 Team app shell and login** (M). Creates `web/apps/studio` and `web/packages/services`. Private app, accounts created by an admin, no public signup. Done when: an unauthenticated visitor sees nothing but the login page.
- [x] **2.2b Local sign-in** (S). `make studio-local` runs the team app and the API against the fake Supabase Auth, with fictional accounts, and every process listens on 127.0.0.1 only. Done when: a team member can sign in locally with no `.env` values, and a check proves nothing listens beyond loopback. Done in PR #24.
- [x] **2.2c Rename to Taban** (S). The business is Taban Digital and this tool Taban Studio (D33, ADR 0021): repo `BekScripts/taban-studio`, packages `taban-domain`, `taban-data-access`, `taban-api-clients` and `taban-services`, web scope `@taban/*`, and every name in code, tests and docs, with no behaviour change. Done when: only the accepted ADRs, links to their file names, and this roadmap's dated decisions and change log still use the old name.
- [x] **2.3 Data model** (M). Clients, sites, site file versions, assets, activity log: rules and repository interfaces in `taban-domain`, Supabase implementations and migrations in `taban-data-access`. **Skill shipped:** `database-change`. Done when: creating a client and saving a site file round-trips through the API and database.
- [ ] **2.4 Intake form** (M). Business info, services, hours, service area, the client's own email address for leads, links to existing website, Facebook and Google listing, free-text notes, chosen package. Done when: a completed intake is stored and viewable.
- [ ] **2.5 Asset upload and processing** (M). Processing workflow in `taban-services`, storage in `taban-data-access`. Images resized and compressed; videos compressed with a poster frame. Done when: a phone photo and a phone video upload and appear in the asset library.
- [ ] **2.6 Live preview** (M). Renders the current site file with phone, tablet and desktop widths. Done when: an edit shows in preview without a manual refresh.
- [ ] **2.7 Structure controls** (M). Theme switcher, per-section layout switcher, reorder, add, remove, hide. List-based, not a canvas. Done when: each control updates the preview and the saved file.
- [ ] **2.8 Content editing** (M). Forms generated from the schema for each section's text, images and options. Done when: every field in the schema can be edited in the app.
- [ ] **2.9 Versions and undo** (S). Snapshot on every save, restore any version. Done when: a restore brings back the exact earlier site.

### Phase 3 — AI generation
*Goal: intake material becomes a complete draft site in minutes.*
*Milestone M3: "intake in, draft site out".*
*Needs before starting: a Claude API key (Aziz creates the account).*

- [ ] **3.1 Generation pipeline v1** (L). Claude client in `taban-api-clients`, pipeline in `taban-services`. Intake to a full site file using structured output, validated against the schema, with automatic repair on invalid output. Usable from the command line first, then from the API. **Skill shipped:** `generation-step`. Done when: all fixture intakes produce valid site files.
- [ ] **3.2 Copy rules and honesty guardrails** (M). Plain, outcome-focused copy. Never invents reviews, statistics, licences, awards or guarantees. Missing facts become flagged placeholders. Done when: tests confirm no invented claims on fixture intakes with gaps.
- [ ] **3.3 Image understanding** (M). Describes each photo, scores quality, assigns photos to sections, writes alt text. Done when: fixture photos land in sensible sections.
- [ ] **3.4 Sample ingestion** (M). Extracts facts and tone from the client's existing site or pasted listing text. Reads reference sites the client likes and proposes a matching theme and layouts. Done when: a reference link changes the proposed design in a visible way.
- [ ] **3.5 Change by prompt** (M). A plain-language request becomes a proposed change to the site file, shown as a before and after, applied only on approval. Done when: ten sample requests produce correct changes.
- [ ] **3.6 Design variations** (S). Three different theme and layout combinations from the same content, viewable side by side. Done when: the three are visibly different and all valid.
- [ ] **3.7 Evaluation set** (M). Ten fixture intakes, a scoring checklist, and logging of time and cost per generation. Done when: one command runs the set and prints a scorecard.

### Phase 4 — Publish
*Goal: one click takes an approved site live on the client's domain.*
*Milestone M4: "version 1 complete, ready for a pilot client".*
*Needs before starting: a Netlify Pro account for client sites (Aziz creates the account).*

- [ ] **4.1 Build service** (M). A workflow in `taban-services` that builds any saved version to a deployable folder using `web/apps/builder`, with logs. Done when: builds are reproducible from a version ID.
- [ ] **4.2 Private preview links** (S). Unguessable URL, not indexed by search engines, with a "Preview by Taban Digital" banner. Done when: a link works on a phone and is absent from the sitemap.
- [ ] **4.3 Netlify publish and rollback** (M). Netlify client in `taban-api-clients`. Creates one hosting site per client, deploys, and can roll back to an earlier deploy. **Skill shipped:** `publish-target`. Done when: publish and rollback both work from the app.
- [ ] **4.4 Custom domain and SSL** (M). Attaches the client's domain and shows the exact DNS steps and their status. **Must never remove or change the client's existing email records** (MX, SPF, DKIM, DMARC and related): read them before any change, show them in the DNS steps as "keep", and confirm they are unchanged after the switch. Done when: a test domain with email records goes live over HTTPS and its email records are identical before and after.
- [ ] **4.5 Forms and lead delivery** (M). Quote form submissions reach the client's own email address, with spam protection. Done when: a test submission arrives.
- [ ] **4.6 Booking** (S). Per-client booking link or embed. Done when: the booking section opens the client's calendar.
- [ ] **4.7 SEO pack** (S). Titles, descriptions, social image, local business structured data. Done when: a structured data validator passes.
- [ ] **4.8 Pre-publish checks** (M). Lighthouse, broken links, missing alt text, leftover placeholders, unverified contact details. Publishing is blocked while any check fails. Done when: a site with a placeholder cannot be published.
- [ ] **4.9 Static export** (S). Download the built site as a zip, for clients who need hosting elsewhere. Done when: the zip runs on any static host.

### Phase 5 — Operate and maintain
*Goal: looking after many live sites takes minutes, which is what makes the Care Plan profitable.*

- [ ] **5.1 Site status board** (S). Draft, in review, live, with revision rounds used.
- [ ] **5.2 Change request log** (S). What the client asked for, when, and which version answered it.
- [ ] **5.3 Bulk rebuild** (M). After a library update, rebuild every live site, compare screenshots, publish only after review. Shows the deploy credit cost before running.
- [ ] **5.4 Monitoring** (S). Uptime and form health per site, with alerts.
- [ ] **5.5 Code export** (S). Export a site as a standalone project for a full custom build or a client handoff.

### Phase 6 — Visual editor
*Goal: drag-and-drop editing on the live preview.*

- [ ] **6.1 Editor spike** (S, time-boxed). Test Puck against our section library and site file. Output is a recommendation, not shipped code.
- [ ] **6.2 Editor integration** (L). Drag to reorder, drop in new sections, edit text in place.
- [ ] **6.3 AI-made sections** (L). Generate a new section that follows the theme tokens, review it, then add it to the library.

### Phase 7 — Later
More hosting targets (AWS is the likely second, once client count makes the saving worthwhile), more themes and trades, extra languages, social post generation from site content. Scoped when we get there.

---

## 5. Order and parallel work

- Phases 0 and 1 run in order. Everything else depends on the site file.
- After M1, Phase 2 (back end and team app) and task 3.1 (generation, as a command-line tool) can run in parallel, since both only need the schema. This is where two developers each running an agent pays off.
- Phase 4 needs M2. Tasks 4.1, 4.2 and 4.9 can start once Phase 1 and task 2.1 are merged.
- Phases 5 and 6 start after a pilot client has gone live.

---

## 6. Decisions

| ID | Decision | Status |
|---|---|---|
| D1 | Project and repo name | **Decided 2026-12-03 by Aziz:** `solise-digitals`, replacing the working name "Studio" |
| D2 | Stack | **Decided 2026-12-03:** Python back end (FastAPI); TypeScript front end in `web/` |
| D3 | Database, login, file storage | **Decided 2026-12-03:** Supabase |
| D4 | AI provider | **Decided 2026-12-03:** Claude API |
| D5 | Hosting for client sites | **Decided 2026-12-03:** Netlify Pro. Compared with AWS Amplify, Azure Static Web Apps and Hostinger (see section 2) |
| D6 | Version 1 site types | Default: the three Build packages, not yet explicitly confirmed |
| D7 | Repo layout | **Decided 2026-12-03 by Aziz:** Python at the root with four packages (domain, data access, API clients, services); front end, its services and mockups in `web/`. Replaces the earlier `backend/` and `frontend/` plan |
| D8 | Python package names | **Decided 2026-12-03:** `solise-` prefix (`solise-domain`, `solise-data-access`, `solise-api-clients`, `solise-services`). The bare names are all taken on PyPI |
| D9 | Licence metadata | Orchestrator default: proprietary, replacing the template's MIT |
| D10 | Jira and Atlassian tooling | Orchestrator default: removed from the repo |
| D11 | Client email | **Decided 2026-12-03:** clients keep their own email. Solise does not provide or manage it. The tool must preserve existing email DNS records (task 4.4) |
| D33 | Rename to Taban | **Decided 2026-12-18 by Aziz:** the business is Taban Digital and this tool is Taban Studio. Repo `BekScripts/taban-studio`, packages `taban-domain`, `taban-data-access`, `taban-api-clients` and `taban-services`, web scope `@taban/*` (ADR 0021) |
| D36 | Task tracking | **Recorded 2026-12-29:** every task is a GitHub issue whose text is the brief. An agent takes only a `ready` issue, works it in its own git worktree on Aziz's Mac, and opens a PR that closes it. The local gate (ADR 0009) stays the bar. Never two issues in progress in the same area |

Parked for later: ownership and agreements with the second developer.

---

## 7. Main risks

- **Section quality sets the ceiling.** Generated sites can only look as good as the library. Budget real design time for 1.2 and 1.3.
- **Invented content.** Fake reviews or claims on a client site are a serious problem. 3.2 and 4.8 exist to stop that and should not be cut.
- **Breaking a client's email.** Connecting a domain changes its DNS. A careless change can take down the client's email. Task 4.4 reads, preserves and re-checks email records.
- **Schema churn.** Changing the site file late is expensive. Version it from day one (1.1) and write migrations.
- **Two languages, one format.** The generated contracts and the freshness check in `make check` (from 1.1) are what keep the two sides from drifting.
- **`taban-services` growing into a catch-all.** Generation, media and publishing all land there. If it gets unwieldy, split it by a brief, not ad hoc.
- **Package boundaries eroding.** `import-linter` from task 0.1 makes a violation fail the build.
- **Editor scope creep.** Phase 6 stays section-level. No free-form canvas.
- **AI cost and speed.** Tracked from 3.7 onward so pricing stays honest.

---

## 8. Change log

- 2026-12-29 — Tasks move to GitHub issues (D36), with a milestone for each of Phases 2 to 6. The task list in section 4 is no longer updated; section 3 describes the new way of working.
- 2026-12-20 — Renamed to Taban (D33, ADR 0021): the business is Taban Digital, the tool Taban Studio, the repo `BekScripts/taban-studio`. Present-tense text uses the new names; the dated decisions and this change log keep the old ones. Tasks 2.2b and 2.2c added, both done.
- 2026-12-03 — v0.6: Aziz initialised `solise-digitals` with his own layout (D1, D7): Python at the root with four packages, front end in `web/` with services and mockups. Packages get the `solise-` prefix (D8). `import-linter` moved from 2.3 into 0.1. Task paths updated throughout. Task 0.1 now on brief v0.5.
- 2026-12-03 — v0.5: Netlify Pro decided for client sites (D5), with the cost comparison recorded. Client email out of scope (D11); task 4.4 must preserve existing email DNS records, and 4.5 sends leads to the client's own address.
- 2026-12-03 — v0.4: repo starts from `python-template`. Decisions D8 to D10 added as defaults. Template review saved separately.
- 2026-12-03 — v0.3: Supabase (D3) and Claude API (D4) decided. Account prerequisites noted on Phases 2, 3 and 4.
- 2026-12-03 — v0.2: Python back end added (D2 decided). Schema defined in Python with generated TypeScript types.
- 2026-12-03 — v0.1 created by the orchestrator.
