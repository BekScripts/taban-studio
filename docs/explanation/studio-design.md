---
type: explanation
title: Studio design direction
---

# Studio design direction

This page is the target the studio redesign builds against: #83 (foundation),
#84 (management screens), #85 (the site editor) and #86 (the audit). It
records what the team app does today, how it looks today, the tokens and
layouts it moves to, and which files each child may touch. It is the reasoning;
the mockups themselves are static HTML in `web/mockups/studio/`.

Two things it is not:

- **Not the client sites.** Generated sites get their look from the themes in
  `contracts/themes.json` and the sections in `@taban/sections`. The studio's
  tokens are its own, and the two never share a variable. The preview frame
  keeps them apart anyway: a client site renders in a sandboxed document of
  its own.
- **Not new behaviour.** Every route, form, field, Server Action, status and
  safeguard below stays as it is. The redesign changes how the app is laid out
  and drawn, not what it does.

Everything below describes `main` at
`2f079e2c0d20facf5b62e3cbf9d485e74f518d64`.

## The direction in one paragraph

A quiet agency workspace: a warm off-white canvas, white panels, ink text and
one deep teal for what you can press. Hierarchy comes from type, spacing and
alignment, not from cards, gradients or badges. One top bar holds where you are
and who you are. Lists are scannable rows. The site editor is three regions on
a desktop (the parts, the preview, the form) and one column on a phone. Every
screen keeps working without JavaScript, by keyboard, and at 320px wide.

## Routes today

### What every route shares

- **No loading states, on purpose.** There is no `loading.tsx`, `error.tsx`
  or `<Suspense>`. The team layout must not stream anything before the
  membership check, so a page renders whole or not at all. The only "loading"
  is a submit button's busy state while JavaScript runs.
- **Access.** `requireMember()` (`src/lib/member.ts`) runs on every page and
  every Server Action. No session redirects to `/login?next=…`; a refused
  token or someone not on the team redirects too. An outage comes back as a
  failure, shown by `<Problem>`.
- **The proxy** (`src/proxy.ts`) refuses any non-GET request from another
  origin, sends signed-out GETs to `/login`, answers other signed-out methods
  with 401, and sets the CSP nonce and security headers. The public and
  session-only paths are in `src/lib/routes.ts`.
- **Errors.** `<Problem>` shows a title, the sentence in `role="alert"`, a
  reference to quote when there is one, and "Try again". Forms that keep what
  was typed show `<FormFailure>` at the top. An unknown or malformed id shows
  the not-found page.
- **No JavaScript.** Every form posts to a Server Action or a route handler
  and works with JavaScript off. The client components (`back-guard`,
  `login-form`, `client-form`, `intake-form`, `site-form`, `site-version-form`,
  `site-editor-form`, `live-version`) only add busy states and focus, except
  `LiveVersion`, which polls.

All paths below are under `web/apps/studio/src/`.

### `/login`

- **Shows:** the sign-in form.
- **Actions:** a plain POST to `/auth/sign-in`, with a hidden `next`.
- **Notices:** from the query string: `?error=credentials`, `rate-limited`,
  `unavailable` or `unexpected`, and `?ended=1`. Each is a focused
  `role="alert"`. `?signed-out=1` isn't an error: a focused `role="status"`,
  on the accent tint.
- **No JavaScript:** works; JavaScript only adds a busy state.
- **Access:** public.

### `/not-on-team`

- **Shows:** that you're signed in but not on the team.
- **Actions:** Sign out.
- **Access:** a session, not membership.

### `/`

- **Shows:** "You're signed in", with your email and role.
- **Actions:** the Clients link in the navigation.
- **Error:** `<Problem>` if the membership check fails.

### `/clients`

- **Shows:** one item per client: its name (a link), then kind · status ·
  "Intake started" or "No intake yet". These are the facts `ClientOut` gives;
  there is no site count, missing-facts count or thumbnail.
- **Actions:** Add a client.
- **Empty:** "No clients yet." **Error:** `<Problem>`.

### `/clients/new`

- **Shows:** the client form: name, kind, contact, email, phone, notes,
  status.
- **Actions:** `createClient`, which redirects to `/clients/{id}`.
- **Errors:** `request.invalid` lands on each field and keeps what was typed;
  anything else shows `<FormFailure>`.

### `/clients/[clientId]`

- **Shows:** the client's details; the intake's state ("Not started",
  "Complete" or "Draft: N facts missing") with its version and what is still
  needed; the sites; the new-site form.
- **Actions:** "Fill in the intake" or "Continue the intake" (hidden when
  archived), "View the intake" (once one is saved), each site's link, and
  `createSite`, which redirects to `/sites/{id}`.
- **Empty:** "No sites yet." A site with no version says "(no version yet)".
- **Errors:** an unknown id is not found; `client.archived` and
  `request.invalid` show inline.

### `/clients/[clientId]/intake`

- **Shows:** the intake, read-only: state, version and save time, "Still
  needed" (each item links to its field in the form), "Still to ask", then each
  group of facts. A missing fact reads "Not known yet"; one that doesn't apply
  reads "None" or "No website".
- **Actions:** Change the intake.
- **Empty:** "Nothing has been saved yet." with a link to fill it in.
  **Archived:** a note instead of the link.

### `/clients/[clientId]/intake/edit`

- **Shows:** the intake form.
- **Actions:** `saveIntake`, with `intent` set to `save`, `more` (add rows)
  or `overwrite`. It never redirects; the same form comes back with its state.
- **Saved:** "Saved as version N. …" in `role="status"`, in the save bar, with
  the focus.
- **Conflict:** a `role="alert"` panel, "Someone else saved this intake", with
  "Open their version in a new tab" and "Save mine as the newest version".
- **Archived:** a message and a link to the read-only view.

### `/sites/[siteId]`

- **Shows, in this order today:** a link back to the client, the site's name,
  the version line ("Version N, saved … by you. Check for a newer version"),
  then **Edit content** (the part switcher and the part's form), then
  **Preview** (page and width choices and the frame), then **Save a version
  from a site file**.
- **Parts** are addressed as `?part=`: `business`, `page:<slug>` (one per
  page) and `media`. An unknown part is not found. With none chosen: "Choose a
  part to edit its words, photos and options." #36 adds `look`, `action` and
  `sections:<slug>`.
- **Actions:**
  - `saveContent`, with `intent` set to `save`, `overwrite`, or for lists
    `add:`, `remove:`, `up:` and `down:` (which change only the form);
  - `saveVersion`, from a `.json` file and an optional note;
  - the page and width choices and the part switcher, all plain links.
- **Saved:** "Saved as version N. The preview shows it." in `role="status"`.
- **Errors:** a summary in `role="alert"` linking to each field.
- **Conflict:** a `role="alert"` panel, "Someone else saved this site", with
  "Open the newest version in a new tab" and "Save mine as the newest
  version".
- **No version:** "No version yet. Save one from a site file to see the
  preview."
- **No JavaScript:** a `<noscript>` note says the preview doesn't update by
  itself.

### Route handlers

| Route | Does |
| --- | --- |
| `POST /auth/sign-in` | Signs in. The body is capped at 16 KiB. Failure goes to `/login?error=…`, success to `next`. |
| `POST /auth/sign-out` | Signs out, sends `Clear-Site-Data: "cache"`, goes to `/login?signed-out=1`. |
| `GET /auth/refresh?next=` | Refreshes the session once, marked by the `__Host-taban-refreshed` cookie. |
| `GET /sites/[siteId]/current` | `{versionId, number}` for `LiveVersion` to poll: 404 for an unknown site, 503 when the API fails. |
| `GET /api/sites/[siteId]/frame/[versionId]?page=&width=` | The preview frame (#35). Widths 375, 768 and 1280, falling back to 375. Sandbox `allow-scripts allow-top-navigation-by-user-activation`, never `allow-same-origin`, repeated as a CSP `sandbox` with `frame-ancestors 'self'`. 401, 404, 405, 500 or 503 come back as a framed message. |

**Builds have no screen.** The API has `start_site_build` and `get_build`, but
nothing in the team app starts or shows a build, and `@taban/services` has no
build method. So no layout below offers Build or Publish. Publish waits for
#48.

## Workflows that must not change

| Workflow | Where it lives | What proves it |
| --- | --- | --- |
| Sign-in and sign-out | `login-form.tsx`, `auth/*/route.ts`, `back-guard.tsx` | `check-browser.ts` (keyboard sign-in, sign-out, the back button), `check-studio-local` |
| Membership | `member.ts`, `member-api.ts`, `proxy.ts`, `/not-on-team` | `server.test.ts`, `check-browser.ts` (session revocation, CSP) |
| Client and site creation | `clients/new/actions.ts`, `clients/[clientId]/actions.ts` | `check-browser.ts`, with JavaScript on and off |
| Intake save and its conflict | `intake/edit/actions.ts`, `intake-form.tsx` | `check-browser.ts` (a full intake on a phone; a stale save with JavaScript off) |
| Content editing (#37) | `sites/[siteId]/actions.ts`, `lib/site-editor/*` | `check-editor.ts` |
| Structure controls (#36) | `lib/structure/*`, `components/structure/*` | #36's own tests |
| Version save and conflict | `base_version_id`, `overwrite_base` in the forms above | `check-editor.ts` |
| The preview frame (#35) | `pages/api/…/frame`, `lib/preview.ts`, `lib/headers.ts` | `check-preview.ts` |
| `LiveVersion` polling | `live-version.tsx`, `lib/live-version.ts`, `current/route.ts` | `check-preview.ts` |
| Builds | the API only | the API's tests |

`make check-studio-local` and `make check-studio-browser` stay the same in
what they assert. A child may change a selector only where the element it
finds moves.

## Before

Every picture below was taken at 1280px and 375px, with fictional data only.
They are in `studio-design/before/`, as `<screen>-<width>.webp`. The last five
rows, #36's structure controls, were taken at `main`
`8e54529ee56b0591f8acb7cb11adfa50bacfcba7` (`8e54529`), before #83 restyled
anything. The rest were taken at `main`
`2f079e2c0d20facf5b62e3cbf9d485e74f518d64` (`2f079e2`).

**They still match `main` at `17acfea`.** The one merge since `2f079e2`
(#77) changed `taban-domain` and the docs, and nothing under `web/`, `src/`
or `contracts/`, so the team app they show is unchanged.

**#36's controls have their own pictures.** #36 (Look, Main button, Sections)
had not merged at `2f079e2`, so the pictures of the site page from that commit
don't show its **Structure** row. The last five rows do.

| Screen | What it shows | 1280px | 375px |
| --- | --- | --- | --- |
| Sign-in | `/login`, signed out | [login-1280](studio-design/before/login-1280.webp) | [login-375](studio-design/before/login-375.webp) |
| Sign-in, refused | `/login?error=credentials` | [login-error-1280](studio-design/before/login-error-1280.webp) | [login-error-375](studio-design/before/login-error-375.webp) |
| Not on the team | `/not-on-team`, as `e2e-stranger@taban.example` | [not-on-team-1280](studio-design/before/not-on-team-1280.webp) | [not-on-team-375](studio-design/before/not-on-team-375.webp) |
| Home | `/` | [home-1280](studio-design/before/home-1280.webp) | [home-375](studio-design/before/home-375.webp) |
| Clients, empty | `/clients`, before any data | [clients-empty-1280](studio-design/before/clients-empty-1280.webp) | [clients-empty-375](studio-design/before/clients-empty-375.webp) |
| Clients | `/clients`, three clients | [clients-1280](studio-design/before/clients-1280.webp) | [clients-375](studio-design/before/clients-375.webp) |
| New client | `/clients/new` | [client-new-1280](studio-design/before/client-new-1280.webp) | [client-new-375](studio-design/before/client-new-375.webp) |
| New client, refused | `/clients/new`, sent empty with JavaScript off | [client-new-errors-1280](studio-design/before/client-new-errors-1280.webp) | [client-new-errors-375](studio-design/before/client-new-errors-375.webp) |
| Client: complete | `/clients/[id]`, Copperlark: intake complete, a site with a version | [client-copperlark-1280](studio-design/before/client-copperlark-1280.webp) | [client-copperlark-375](studio-design/before/client-copperlark-375.webp) |
| Client: draft | `/clients/[id]`, Fern & Fade: a draft intake, a site with no version | [client-fern-1280](studio-design/before/client-fern-1280.webp) | [client-fern-375](studio-design/before/client-fern-375.webp) |
| Client: new | `/clients/[id]`, Clovermint: no intake, no site | [client-clovermint-1280](studio-design/before/client-clovermint-1280.webp) | [client-clovermint-375](studio-design/before/client-clovermint-375.webp) |
| Intake, complete | `/clients/[id]/intake` | [intake-complete-1280](studio-design/before/intake-complete-1280.webp) | [intake-complete-375](studio-design/before/intake-complete-375.webp) |
| Intake, draft | `/clients/[id]/intake` | [intake-draft-1280](studio-design/before/intake-draft-1280.webp) | [intake-draft-375](studio-design/before/intake-draft-375.webp) |
| Intake, none | `/clients/[id]/intake` | [intake-empty-1280](studio-design/before/intake-empty-1280.webp) | [intake-empty-375](studio-design/before/intake-empty-375.webp) |
| Intake form | `/clients/[id]/intake/edit` | [intake-edit-1280](studio-design/before/intake-edit-1280.webp) | [intake-edit-375](studio-design/before/intake-edit-375.webp) |
| Intake conflict | `/clients/[id]/intake/edit`, a stale save with JavaScript off | [intake-conflict-1280](studio-design/before/intake-conflict-1280.webp) | [intake-conflict-375](studio-design/before/intake-conflict-375.webp) |
| Intake conflict, close up | the panel alone | [intake-conflict-panel-1280](studio-design/before/intake-conflict-panel-1280.webp) | [intake-conflict-panel-375](studio-design/before/intake-conflict-panel-375.webp) |
| Site, no part | `/sites/[id]` | [site-1280](studio-design/before/site-1280.webp) | [site-375](studio-design/before/site-375.webp) |
| Site, content part | `/sites/[id]?part=business` | [site-business-1280](studio-design/before/site-business-1280.webp) | [site-business-375](studio-design/before/site-business-375.webp) |
| Site, home page part | `/sites/[id]?part=page:` | [site-page-home-1280](studio-design/before/site-page-home-1280.webp) | [site-page-home-375](studio-design/before/site-page-home-375.webp) |
| Site, media part | `/sites/[id]?part=media` | [site-media-1280](studio-design/before/site-media-1280.webp) | [site-media-375](studio-design/before/site-media-375.webp) |
| Site, saved | `?part=business` after Save, JavaScript off | [site-business-saved-1280](studio-design/before/site-business-saved-1280.webp) | [site-business-saved-375](studio-design/before/site-business-saved-375.webp) |
| Site, saved, close up | the `role="status"` line alone | [site-business-saved-bar-1280](studio-design/before/site-business-saved-bar-1280.webp) | [site-business-saved-bar-375](studio-design/before/site-business-saved-bar-375.webp) |
| Site conflict | `?part=business`, a stale save with JavaScript off | [site-conflict-1280](studio-design/before/site-conflict-1280.webp) | [site-conflict-375](studio-design/before/site-conflict-375.webp) |
| Site conflict, close up | the panel alone | [site-conflict-panel-1280](studio-design/before/site-conflict-panel-1280.webp) | [site-conflict-panel-375](studio-design/before/site-conflict-panel-375.webp) |
| Site, no version | `/sites/[id]`, Fern & Fade's site | [site-no-version-1280](studio-design/before/site-no-version-1280.webp) | [site-no-version-375](studio-design/before/site-no-version-375.webp) |
| Not found | an unknown client id | [not-found-1280](studio-design/before/not-found-1280.webp) | [not-found-375](studio-design/before/not-found-375.webp) |
| Site, Look | At `8e54529`: `?part=look`, Copperlark | [site-look-1280](studio-design/before/site-look-1280.webp) | [site-look-375](studio-design/before/site-look-375.webp) |
| Site, Main button | At `8e54529`: `?part=action`, Copperlark | [site-action-1280](studio-design/before/site-action-1280.webp) | [site-action-375](studio-design/before/site-action-375.webp) |
| Site, Sections | At `8e54529`: `?part=sections:`, Copperlark's home page | [site-sections-1280](studio-design/before/site-sections-1280.webp) | [site-sections-375](studio-design/before/site-sections-375.webp) |
| Site, Look, colour refused | At `8e54529`: Clovermint, after saving the primary colour `#ffcc00`, JavaScript off. Not Copperlark: its theme accepts that yellow | [site-look-colour-panel-1280](studio-design/before/site-look-colour-panel-1280.webp) | [site-look-colour-panel-375](studio-design/before/site-look-colour-panel-375.webp) |
| Site, Sections, removal asked | At `8e54529`: Copperlark, after pressing Remove on the home page's video section, JavaScript off. Nothing is removed yet | [site-sections-remove-1280](studio-design/before/site-sections-remove-1280.webp) | [site-sections-remove-375](studio-design/before/site-sections-remove-375.webp) |

**Reading them:**

- **Whole pages, one window high.** Each is the whole page at a window 800px
  high (812px at 375). The editor's save bar is sticky, so in a whole-page
  picture it appears where the first screen ends, over the form. On screen it
  stays at the bottom of the window.
- **The home page part is shrunk.** At both widths it is half scale to fit
  250 KB. At 375px it is cut at 16,000px of its 16,582px.
- **"Photo to come" is real.** The fixture's site file was saved without its
  media, so the frame shows the renderer's own placeholders.
- **An empty preview box is the capture, not the app.** In a whole-page
  picture Chrome often leaves the sandboxed frame blank. The app served every
  frame.
- **The dev badge is removed.** `next dev` adds a floating "N" badge that the
  product never shows; it was removed from the page before each picture.
- **`<Problem>` is not pictured.** Reaching it would mean stopping the API
  under a running app. It reads: "The Taban Studio API isn't reachable" (or
  "We can't check your sign-in right now", or "Something went wrong on our
  side"), then the sentence, a reference when there is one, and "Try again".
  `clients-error.html` mocks it in the new shell.

### How they were taken

The script that took them is not committed: a reusable screenshot command
would be a separate issue. These are its steps, so anyone can take them again.

1. **Start the stack** in a worktree: `make studio-local`. It runs the team
   app, the test API, a fake Supabase Auth and a throwaway PostgreSQL in a
   temporary folder, all on 127.0.0.1, and deletes the database on exit. It
   reads no `.env`. Never use `make studio` or a real database for this.
2. **Drive Chrome** with `@taban/headless-chrome` (`launchChrome`,
   `Tab.open`), from a script outside the repository. Node 24 imports the
   package's `src/index.ts` directly; nothing is installed.
3. **Sign in through the login form:** as `e2e-stranger@taban.example` for
   `/not-on-team`, then as `e2e-member@taban.example` for everything else.
   These accounts exist only in the fake auth.
4. **Enter the data through the studio's own forms**, with JavaScript off
   (`Emulation.setScriptExecutionDisabled`) so each step is a page load:
   - three clients from `fixtures/sites/`: Copperlark Plumbing (Trade,
     Active, `jobs@copperlark-plumbing.example`, (555) 555-0111), Fern & Fade
     Studio (Beauty, Active, (555) 555-0122) and Clovermint Lawn Co. (Home
     services, Lead, (555) 555-0133);
   - Copperlark's intake, complete, from its fixture's business facts;
   - Fern & Fade's intake, a draft: only the trade and the phone;
   - a site for each of the first two;
   - Copperlark's `site.json`, uploaded through "Save a version from a site
     file" (`DOM.setFileInputFiles`);
   - for the refused colour alone, a site for Clovermint with its `site.json`.
5. **Make the conflicts with two tabs.** Open the same form in a second tab
   (`Target.createTarget`), save there, then save the first.
6. **Capture each screen** at 1280 and then 375px:
   - set the window with `Emulation.setDeviceMetricsOverride`: 1280 by 800,
     or 375 by 812 with `mobile: true`, and a scale factor of 1;
   - remove the dev badge (`nextjs-portal`);
   - read the page's height with `Page.getLayoutMetrics`;
   - call `Page.captureScreenshot` with `format: "webp"`,
     `captureBeyondViewport: true` and a clip of the whole page (16,000px at
     most). The close-ups clip to the element's box, with 24px around it.
7. **Keep each file under 250,000 bytes.** Try quality 80, then 65, then 50;
   then half scale at 65 and 50; and only then cut the page to three screens.
   Say in its caption which was used.

## Tokens

The tokens are CSS custom properties in `web/mockups/studio/tokens.css`. #83
moved them into the team app's `globals.css`, replacing the ones before the
redesign. #86 removed the seven old names that changed, and a test fails if
one comes back:

| Today | Becomes |
| --- | --- |
| `--page` | `--canvas` |
| `--text` | `--ink` |
| `--muted` | `--ink-muted` |
| `--line` | `--line` |
| `--line-strong` | `--line-control` |
| `--accent` (blue `#1d4ed8`) | `--accent` (teal `#0f5e5b`) |
| `--alert` / `--alert-surface` | `--danger` / `--danger-subtle` |
| `--surface-hover` | `--surface-sunken` |

### Colour

| Token | Value | Use |
| --- | --- | --- |
| `--canvas` | `#f7f5f0` | the page: a warm off-white |
| `--surface` | `#ffffff` | panels, inputs, the top bar |
| `--surface-sunken` | `#efebe3` | row hover, the parts column, the preview stage |
| `--ink` | `#1b1f1e` | text |
| `--ink-muted` | `#585e5b` | secondary text, meta lines, hints |
| `--line` | `#e1dcd2` | dividers. Decorative only: never the only edge of a control |
| `--line-control` | `#7c817e` | the border of every input, select and secondary button |
| `--accent` | `#0f5e5b` | the primary button, links, the chosen part, focus |
| `--accent-hover` | `#0b4d4a` | the primary button and links, hovered |
| `--accent-pressed` | `#083c3a` | the primary button, pressed |
| `--accent-subtle` | `#e2eeec` | the chosen part's and choice's background |
| `--on-accent` | `#ffffff` | text on the accent |
| `--danger`, `--danger-subtle` | `#b3261e`, `#fbeae7` | errors, `<Problem>` |
| `--warning`, `--warning-subtle` | `#8a5300`, `#fbf0db` | the conflict panel, "Not saved" |
| `--success`, `--success-subtle` | `#1f6b3d`, `#e5f1e8` | "Saved as version N" |
| `--focus` | the accent | the focus ring |

**Why deep teal.** It reads as calm and professional without being the
default blue of most dashboards, and it holds 7.57:1 against white. That
leaves room for hover and pressed shades that stay legible. Warm neutrals
around it keep the app from feeling clinical.

### Contrast

**How it was computed.** WCAG 2.2 contrast: each colour's relative luminance
from its sRGB channels (linearised at 0.04045), then `(L1 + 0.05) / (L2 +
0.05)`. The numbers come from the repo's own `taban_domain.contrast_ratio`,
floored to two decimals by `floor_ratio`, as the theme checks are. A separate
script agreed to within 0.01, and the orchestrator recomputed every pair
independently in review.

**Text** needs at least 4.5:1. Every pair passes; the lowest is warning on
sunken, 5.32:1.

| Text | on canvas | on surface | on sunken | on a tint |
| --- | --- | --- | --- | --- |
| ink `#1b1f1e` | 15.28 | 16.64 | 14.00 | accent-subtle 14.01, danger 14.29, warning 14.73, success 14.33 |
| ink-muted `#585e5b` | 6.08 | 6.63 | 5.57 | accent-subtle 5.58, danger 5.69, warning 5.86, success 5.70 |
| accent `#0f5e5b` | 6.95 | 7.57 | 6.37 | accent-subtle 6.37, danger-subtle 6.50 |
| accent-hover `#0b4d4a` | 8.86 | 9.65 | 8.12 | |
| danger `#b3261e` | 5.99 | 6.53 | 5.49 | its own 5.61 |
| warning `#8a5300` | 5.80 | 6.32 | 5.32 | its own 5.60 |
| success `#1f6b3d` | 5.96 | 6.50 | 5.47 | its own 5.59 |
| on-accent `#ffffff` | on accent 7.57, accent-hover 9.65, accent-pressed 12.22 | | | |

**Control borders and the focus ring** need at least 3:1. The lowest is
3.33:1.

| Edge | on canvas | on surface | on sunken | on a tint |
| --- | --- | --- | --- | --- |
| line-control `#7c817e` | 3.63 | 3.96 | 3.33 | accent-subtle 3.33, danger-subtle 3.40 |
| focus `#0f5e5b` | 6.95 | 7.57 | 6.37 | |

`--line` is 1.25:1 on canvas. That is why it only divides things, and never
draws the edge of something you can press.

**Colour is never the only signal:**

- links in running text are underlined;
- the chosen part also has `aria-current`, weight 600 and a 3px bar;
- a chosen page or width also has `aria-current`, weight 600 and a heavier
  border;
- status is always a word;
- the save state's dot sits beside words that say the same thing.

**The ring sits outside its control** with a 2px gap, so it is measured
against the canvas or surface behind it, never against the teal button
itself.

### Type

- **The system font stack**, as today: `system-ui, -apple-system, "Segoe UI",
  Roboto, "Helvetica Neue", Arial, sans-serif`. No web font, no font CDN,
  nothing to license, download or self-host.
- **Two weights:** 400 and 600.
- **Numbers line up:** `font-variant-numeric: tabular-nums` for versions,
  dates and phone numbers.
- **Prose is capped** at about 70 characters a line.

| Token | 375px | 1280px |
| --- | --- | --- |
| `--text-sm` (meta, hints) | 0.875rem / 1.25rem | same |
| `--text-base` (body, controls) | 1rem / 1.5rem | same |
| `--text-h3` | 1rem / 1.5rem, 600 | 1.0625rem / 1.5rem, 600 |
| `--text-h2` | 1.125rem / 1.5rem, 600 | 1.25rem / 1.75rem, 600 |
| `--text-h1` | 1.375rem / 1.75rem, 600 | 1.75rem / 2.25rem, 600 |

The larger heading sizes start at 1024px.

### Space, shape, focus and shadow

- **Spacing:** a 4px scale, `--space-1` to `--space-8`: 4, 8, 12, 16, 24, 32,
  48 and 64px.
- **Radii, modest:** `--radius-control` 4px, `--radius-panel` 6px. No pills.
- **Borders:** 1px for lines and controls; 2px for the current page in the
  navigation; a 3px bar for the chosen part; a 4px edge on a state panel.
- **Focus, one style everywhere:** `outline: 3px solid var(--focus);
  outline-offset: 2px` on `:focus-visible`. That is today's width, kept.
- **One shadow,** `--shadow-raised: 0 1px 3px rgb(27 31 30 / 0.12)`, on the
  sticky save bar only. No edge depends on it.
- **Targets:** at least 44px tall below 768px; 32 to 40px on a desktop.
- **Widths:** management pages are capped at 1120px. The editor uses the full
  width: 248px of parts, the preview, and a 400px inspector.

### Motion

- `--duration-fast` 120ms and `--duration-base` 180ms, with `--ease-out:
  cubic-bezier(0.2, 0, 0, 1)`.
- Only colour, background and border change over time: a hover, a disclosure
  opening. Nothing slides in, fades in or moves.
- Under `prefers-reduced-motion: reduce` both durations are 0ms and every
  transition is off.

## Layouts

The mockups are static HTML in `web/mockups/studio/`, using `tokens.css` and
`mockup.css`. They have no JavaScript and use fictional data from the fixtures.
Each reflows from 320px to 1280px. Open `index.html` to reach them all.

Links that lead to a screen with no mockup go to the "Not mocked here" note in
`index.html`, never to a made-up address.

**Checked:**

- **No sideways scroll:** none at 320, 375, 768, 1024 or 1280px, on every
  file.
- **axe:** axe-core 4.14.1 (the version the browser check already uses), with
  colour contrast on, finds nothing at 1280 and 375px.
- **Keyboard:** the editor's tab order was recorded by pressing Tab, at both
  widths (below).

Their pictures are in `studio-design/layouts/`.

**Borrow patterns, never assets.** Each layout below names the product pattern
it borrows. The patterns come from the vendors' public help pages:

- [Wix Studio's workspace](https://support.wix.com/en/article/wix-studio-a-tour-of-the-workspace)
  and [site management](https://support.wix.com/en/article/wix-studio-managing-sites-in-a-workspace)
- [Duda's project dashboard](https://support.duda.co/hc/en-us/articles/26519232642583-Project-Dashboard)
  and [client management](https://support.duda.co/hc/en-us/articles/26519392519575-Manage-Clients)
- [GoDaddy's website editor](https://www.godaddy.com/en-uk/help/get-to-know-the-website-editor-42676)
- [Webflow's editor](https://help.webflow.com/hc/en-us/articles/33961260162323-Intro-to-Webflow)
  and [breakpoints](https://help.webflow.com/hc/en-us/articles/33961300305811-Breakpoints-overview)
- [Framer's preview](https://www.framer.com/help/articles/how-to-preview-your-site/)

Nothing of theirs is copied, traced or committed: no screenshot, logo, icon,
colour or exact layout. The proportions, colours and type here are our own.

### The app shell

`shell.html`, with the home page inside it.

![The app shell at 1280px](studio-design/layouts/shell-1280.webp)

![The app shell at 375px](studio-design/layouts/shell-375.webp)

- **One top bar:**
  - "Taban Studio";
  - the navigation, which holds one link, Clients, marked as current with a
    2px teal underline and `aria-current`;
  - on the right, the member's email and role, and Sign out.
- **Below 768px:** the account folds into an "Account" disclosure (`<details>`)
  holding the email, the role and Sign out. The navigation stays a plain
  visible link.
- **Navigation:** a "Skip to content" link, visible on focus, comes first.
  Nested pages show a breadcrumb (Clients / client).
- **The home page** keeps today's facts, "You're signed in" with the email and
  role, and adds one link onward to the clients.
- **Borrows** Wix Studio's workspace bar, which keeps where you are and who you
  are in one stable place, and Duda's breadcrumb for project context.
- **Why:** orientation stays the same on every page with one bar, and the page
  below gets the whole width.
- **Leaves out:**
  - a sidebar of destinations (there is one destination);
  - a hamburger, which would hide a single link;
  - "Templates", "Analytics" or anything that doesn't exist yet;
  - every logo and icon from those products.

### The clients list

`clients.html`, `clients-empty.html` and `clients-error.html`.

![The clients list at 1280px](studio-design/layouts/clients-1280.webp)

![The clients list at 375px](studio-design/layouts/clients-375.webp)

- **768px and wider:** a real `<table>`, with columns Client, Kind, Status and
  Intake and an action at the row's end. The client's name is the row's link.
  "Intake →" goes to that client's existing intake route.
- **Below 768px:** the same facts as a plain list, one item per client: the
  name, then "kind · status · intake", then the intake link.
- **Status is plain text:** "Lead", "Active", "Archived", "Intake started",
  "No intake yet". No pills, no badges.
- **The primary action:** Add a client, top right; full width on a phone.
- **Empty:** "No clients yet." with Add a client beside it.
- **Error:** today's `<Problem>` words, in the new shell, with Try again.
- **No search.** It would be new behaviour, and the redesign adds none. It
  could be its own issue later. The list stays scannable through the table and
  the plain list.
- **Borrows** Wix Studio's site list view (one scannable row per item, actions
  at the row's end) and Duda's client list (each client's facts in columns).
- **Why:** the team scans names and states. Rows show the most per screen, and
  a table reads column by column.
- **Leaves out:** thumbnail cards (no rendered thumbnails exist), folders, bulk
  actions, and filters for facts the API doesn't give.

![The clients list, empty, at 1280px](studio-design/layouts/clients-empty-1280.webp)

![The clients list, failed, at 1280px](studio-design/layouts/clients-error-1280.webp)

### The client overview

`client.html`, for Copperlark Plumbing.

![The client overview at 1280px](studio-design/layouts/client-1280.webp)

![The client overview at 375px](studio-design/layouts/client-375.webp)

- **The header:** the breadcrumb, the client's name, then "Trade · Active".
- **The next step,** at the header's right: a label and one existing link,
  worked out from what the page already loads. It is never a new action:
  - no intake: "Fill in the intake";
  - a draft: "Continue the intake";
  - complete with no site: points to Add site;
  - otherwise: "Open" and the site's name;
  - archived: no next step.
- **The main column:**
  - **Intake:** its state and version, then "Continue the intake" and "View
    the intake".
  - **Sites:** the sites as rows, each the site's name as a link, or "(no
    version yet)". Then the new-site form, on one line.
- **The side column:** Details, holding the contact, email and phone.
- **Below 1024px:** one column, in that order.
- **Borrows** Duda's project dashboard: one page per project, with its state
  and the next thing to do.
- **Why:** it answers "where is this client up to?" at a glance.
- **Leaves out:** statistics, activity feeds and tiles. It shows no version
  dates on site rows, because this page doesn't load them.

### The site editor workspace

`editor.html` (the business part, just saved) and `editor-conflict.html`.

![The site editor at 1280px](studio-design/layouts/editor-1280.webp)

![The site editor with a conflict at 1280px](studio-design/layouts/editor-conflict-1280.webp)

**Three regions on a desktop (1200px and wider).**

- **Left, the parts** (248px), in two groups:
  - **Content:** Business, each page, Photos and videos (#37);
  - **Structure:** Look, Main button, and Sections on each page (#36).

  The chosen part has a teal bar, a tint and `aria-current="page"`. At the
  column's foot, "Save a version from a site file" stays as a disclosure; it
  renders open when the site has no version.
- **Centre, the preview:**
  - the page choices and the width choices, Phone (375), Tablet (768) and
    Desktop (1280), as today's plain links with `aria-current`;
  - below them, the #35 frame, unchanged: its real width, sandbox and CSP.

  A frame wider than its stage scrolls inside the stage; the page never scrolls
  sideways. The frame is not scaled down, because scaling would show a 1280px
  site at a width its own media queries never see.
- **Right, the inspector** (400px):
  - the part's name over "Edit content", then the part's form, unchanged;
  - a sticky save bar holding the save state and "Save" with the part's name.

**From 768 to 1199px** the parts become a "Part: Business" disclosure in a row
above, and the preview and inspector sit side by side.

**Below 768px, one column:**

1. the part picker;
2. a "Skip to the form" link that appears on focus;
3. the page and width choices;
4. the preview, capped at 70vh and scrolling inside itself;
5. the form, with its sticky save bar.

![The part picker open at 375px](studio-design/layouts/editor-picker-open-375.webp)

![The first screen at 375px](studio-design/layouts/editor-screen-top-375.webp)

![Skip to the form, focused, at 375px](studio-design/layouts/editor-skip-focused-375.webp)

![The form in view at 375px, with its save bar](studio-design/layouts/editor-screen-form-375.webp)

**The save state shows only what the API returns:**

- **The version line:** today's `LiveVersion` line, "Version 8, saved Dec 31,
  2026, 3:24 AM UTC by you. Check for a newer version". Today's page already
  shows who saved the version, so "by you" stays.
- **After a save:** "Saved as version 8. The preview shows it." in
  `role="status"`, with a green dot.
- **Refused:** today's error summary.
- **A conflict:** "Not saved: someone else saved a newer version."

Nothing guesses whether there are unsaved changes: that would need new
JavaScript.

**The conflict panel** keeps today's words and both of today's actions. It
sits at the top of the inspector, on the warning tint with a 4px warning edge,
in `role="alert"`.

**No Build or Publish button.** There is no build screen today, and Publish
waits for #48.

**Tab order.** The source order is parts, then preview, then inspector, at
every width, so on a desktop the keyboard goes left to right, as the eye does.
Recorded by pressing Tab through `editor.html` at 1280px:

1. **Skip to content.**
2. **The top bar:** Clients (current), Sign out.
3. **The workspace header:** the breadcrumb's Clients and Copperlark
   Plumbing, then Check for a newer version.
4. **The parts:** Business (current), Home, Services, Contact, Photos and
   videos, Look, Main button, Sections on Home, Sections on Services, Sections
   on Contact. Then the "Save a version from a site file" disclosure.
5. **The preview:** Skip to the form, which appears on focus. Then the
   pages, Home (current), Services and Contact; the widths, Phone (375)
   (current), Tablet (768) and Desktop (1280); and the frame.
6. **The inspector:** Name, Trade, Kind, Tagline, Phone, and the rest of the
   part's fields, then Save Business.

At 375px the order is the same, with two differences. In the top bar,
Account replaces Sign out. In the parts, the "Part: Business" disclosure
replaces the ten links. On a phone, "Skip to the form" jumps past the preview
straight to the inspector.

**The borrowed patterns:**

- **Webflow:** a navigator on the left, and the settings for what you chose on
  the right.
- **GoDaddy's editor:** the preview in the centre, with controls in context
  beside it.
- **Webflow's breakpoints and Framer's preview:** device-width choices above a
  visitor-like preview.

**Why:** pick a part, edit it, and see it, in one view, with the structured
forms kept.

**Leaves out:**

- drag and drop, and selecting on the canvas (#60 and #61 stay separate);
- dark editor chrome;
- a scaled-down preview;
- every icon and asset of those products.

## Rules for every child

- **Only destinations that exist.** No dead links, no mock menus, no
  "Templates" or "Analytics".
- **No generic dashboard styling.** No oversized cards, gradients, badge
  clutter or ornamental tiles. Hierarchy comes from type, spacing and
  alignment.
- **Status is words.** A dot or a tint may sit beside the words, never replace
  them.
- **Every workflow above is kept:**
  - every field;
  - every Server Action;
  - no-JavaScript operation;
  - validation;
  - save and stale-conflict handling;
  - the frame's sandbox and CSP.
- **Nothing new.** No new API, field, status, feature or dependency. No font
  CDN, external service or credential.
- **Borrow patterns, never assets.**
- **Every pull request shows:**
  - before and after pictures at 1280 and 375px, taken by the steps above;
  - axe with contrast on;
  - a keyboard walkthrough;
  - no sideways scroll from 320px.

## The same state looks the same everywhere

#86 found one state said or drawn in several ways. Each now has one form, from
one component, and `make check-studio-browser` compares every page with it.

| State | What it says | How it looks | Drawn by |
| --- | --- | --- | --- |
| Empty | what isn't there yet, then the page's own link to add it, if it has one | a surface panel with a 1px line, a 6px radius and 32px by 24px of padding | `components/empty.tsx` |
| Saving | "Saving…" or "Adding…" on the button, and once in a hidden `role="status"` line that is there, empty, before the save | the button, disabled | `Working` in `components/form-status.tsx`; the site editor's save bar |
| Saved | "Saved as version N. …" in `role="status"`, with the focus | the success tint and a green dot | `SavedLine` in `components/form-status.tsx` |
| Refused, failed or asking first | `role="alert"`, with the focus | the danger tint, with a 4px danger edge on the left only | `[role="alert"]` in `globals.css` |
| Someone else saved | `role="alert"`, under "Someone else saved this …" | the warning tint, with a 4px warning edge | `.conflict` in the form's CSS module |

- **Said once.** One message has one live region. A question asked in an alert
  isn't repeated in a status line.
- **The save bar never hides the focus.** The intake form and the site editor
  both set `scroll-padding-block`, so what Tab reaches stops clear of it.
- **Without JavaScript** the saved line sits in the save bar, which sticks to
  the screen, so the result shows without scrolling. The browser moves the
  focus there through `autofocus`.
- **A link on its own line is a target:** at least 24px tall, and 44px on a
  phone. A link inside a sentence is left as text.

## Files for #83, #84 and #85

They run in that order, so the test files they share never change at the same
time. All paths are under `web/apps/studio/`.

**#83, the foundation:**

- `src/app/globals.css`
- `src/app/(team)/layout.tsx`, `src/app/(team)/team.module.css`,
  `src/app/(team)/page.tsx`
- `src/app/page-shell.module.css`, `src/app/login/page.tsx`,
  `src/components/login-form.tsx`, `src/components/login-form.module.css`,
  `src/app/not-on-team/page.tsx`, `src/app/not-found.tsx`
- `src/components/form.module.css`, `src/components/problem.tsx`,
  `src/components/problem.module.css`, `src/components/form-failure.tsx`,
  `src/components/sign-out-button.tsx`,
  `src/components/sign-out-button.module.css`
- New: `src/components/button.module.css`, for the primary, secondary and
  quiet buttons and a link styled as a button
- Tests: `src/components/problem.test.tsx`, the shell and sign-in parts of
  `src/server.test.ts` and `scripts/check-browser.ts`

**#84, the management screens:**

- `src/app/(team)/clients/page.tsx`, `src/app/(team)/clients/clients.module.css`
- `src/app/(team)/clients/new/page.tsx`, `src/components/client-form.tsx`
- `src/app/(team)/clients/[clientId]/page.tsx`, new
  `src/app/(team)/clients/[clientId]/client.module.css`,
  `src/components/site-form.tsx`
- `src/app/(team)/clients/[clientId]/intake/page.tsx`,
  `src/app/(team)/clients/[clientId]/intake/intake.module.css`
- `src/app/(team)/clients/[clientId]/intake/edit/page.tsx`,
  `src/components/intake-form.tsx`, `src/components/intake-form.module.css`
- Tests: the clients and intake parts of `src/server.test.ts` and
  `scripts/check-browser.ts`

**#85, the site editor:**

- `src/app/(team)/sites/[siteId]/page.tsx`, `src/app/(team)/sites/sites.module.css`
- `src/components/site-editor/site-editor-form.tsx`,
  `src/components/site-editor/site-editor.module.css`,
  `src/components/site-editor/controls.tsx` and its test (markup only)
- `src/components/live-version.tsx`, `src/components/site-version-form.tsx`
- #36's `src/components/structure/*` and its CSS module: styles and markup
  only
- New: `src/components/site-editor/part-picker.tsx` (the `<details>` part
  picker), `src/app/(team)/sites/workspace.module.css`
- Tests: `scripts/check-editor.ts`, `scripts/check-preview.ts`, and the site
  parts of `src/server.test.ts`

**No child touches:**

- any `actions.ts`;
- anything in `src/lib/`, including `site-editor/`, `structure/`,
  `preview.ts`, `headers.ts`, `routes.ts`, `member.ts`, `member-api.ts` and
  `live-version.ts`;
- `src/proxy.ts`;
- the route handlers under `src/app/auth/` and `sites/[siteId]/current/`;
- the frame under `src/pages/api/`;
- `instrumentation.ts`, `settings.ts`, `next.config.*` and `package.json`.

## Left for other issues

- **Search on the clients list.** It would be new behaviour, so it isn't
  here. A separate issue could add it, server-side and without JavaScript.
- **A `make studio-screenshots` target** that takes the pictures above by
  command, if it is wanted.
- **The status board** (#55). The clients list shows only per-client facts
  `ClientOut` already gives.
- **Build and Publish.** Publish arrives with #48, and the editor shows it
  only then.

## Related

- [Architecture](architecture.md): where the team app sits
- [Roadmap](../reference/site-system-roadmap.md): the phases and decisions
