---
name: studio-screen
description: Add or change a screen (a page or route handler) in the team app, web/apps/studio. Covers where it goes, protection by default with requireMember(), getting data through @taban/services, showing failures with <Problem>, client components only for small widgets, URLs from the request only through safeNext, the security headers and nonce, tests (unit and the built-server test), accessibility, and the real-browser check. Use whenever the task mentions the team app, the studio, a screen, a page, a form, a route handler under web/apps/studio, Next.js, or @taban/services.
---

# Team app screens

Every screen is added the same way. The home page,
`web/apps/studio/src/app/(team)/page.tsx`, is the template: read it first.
ADR 0020 records how sign-in and the session work, and why.

## Where a screen goes

| It is | Put it in |
| --- | --- |
| a page for team members | `src/app/(team)/<name>/page.tsx` |
| a form's server action | `src/app/(team)/<name>/actions.ts`, beside the page (see Forms) |
| another endpoint for team members | `src/app/(team)/<name>/route.ts` |
| its styles | a CSS Module beside it: `<name>.module.css` |
| a widget that needs the browser (a button state, a confirm) | `src/components/<name>.tsx` with `"use client"` |

`(team)` is a route group: it adds nothing to the URL, and its layout draws
the header and the navigation area. Add the screen's link to that area.

**`src/pages/` holds one file and no more**: the site preview's frame
(`src/pages/api/sites/[siteId]/frame/[versionId].ts`). See "The site
preview's frame" below. Everything else is the App Router.

Only `/login`, the three `/auth/*` handlers, `/robots.txt`, `/icon.svg` and
`/not-on-team` live outside `(team)`. They are the public and session lists
in `src/lib/routes.ts`. A new public page needs an ADR, because it changes
ADR 0020.

## Protected by default, in three layers

1. **The proxy** (`src/proxy.ts`) sends a visitor without a session to
   `/login`. It refuses any non-GET request whose `Origin` isn't
   `STUDIO_ORIGIN` (403), so a handler never checks the origin itself. It is
   a convenience, not the gate.
2. **`requireMember()`** is the first call in **every** `page.tsx` and
   `route.ts` under `(team)`. It asks the API who the token belongs to.
   React's `cache()` makes the layout's and the page's calls one request to
   the API. Never rely on the layout: Next.js doesn't re-run it between the
   pages under it.
3. **The API** checks every token and the team.

`src/routes.test.ts` fails if a page or handler outside the lists doesn't
contain `await requireMember()`. It is a tripwire, not the gate.

**Never add a `loading.tsx`** above or inside `(team)`. Nothing may stream
before the membership check, or a redirect stops being a real redirect.

## Data through `@taban/services`

Screens get data only from `@taban/services`; only it imports
`@taban/api-client` (ESLint enforces it). Get data in the server component,
after the gate:

```tsx
export default async function HomePage() {
  const gate = await requireMember();
  if (!gate.ok) return <Problem failure={gate.failure} retry={gate.path} />;
  const { member } = gate;
  return (
    <section aria-labelledby="home-title">
      <h1 id="home-title">You're signed in</h1>
      …
    </section>
  );
}
```

A new API call is a function in `@taban/services` (`src/services.ts`),
returning an `Outcome`. Build the services per request, as `requireMember()`
does; never keep a client in a module variable. Nothing user-specific may be
shared between requests, and no API call is cached.

## Failures

Every call returns an `Outcome`. `settle()` in `src/lib/respond.ts` is the
one place a failure becomes behaviour:

| Failure | What happens |
| --- | --- |
| `session-expired` | redirect to `/auth/refresh`, which refreshes once and comes back once |
| `sign-in` | redirect to `/login?ended=1` |
| `not-on-team` | redirect to `/not-on-team` |
| `unavailable`, `internal`, `api-unreachable` | the page renders `<Problem>`: a message, the request id, "Try again"; never a sign-out |
| `problem` | the screen handles it: field errors for a form |

A route handler can refresh in place: give its `TokenSource` a `refresh`, and
`call()` refreshes once and retries once.

## Forms

A form posts to a **server action** through `useActionState`, so it works
with JavaScript off: React posts the form and renders the page again with
what the action returns. A refused post therefore comes back with everything
typed, without putting it in a URL or a cookie (ADR 0026). `/clients/new` is
the small worked example (`actions.ts`, `lib/client-form.ts`,
`components/client-form.tsx`); the intake form is the large one.

- **The action** lives in an `actions.ts` beside its page, starting with
  `"use server";`, and exports only async functions. Each calls
  `await requireMember()` before anything else, reads every field with
  `readText` (`lib/forms.ts`), which bounds it, and logs nothing.
  `routes.test.ts` fails on any of these, and on `"use server"` anywhere else.
  Success may redirect through `safeNext` to another page. A form that stays
  on its page after saving (the intake) returns its new state instead: never
  remount a form under a new `key`, or React drops a refused post's answer.
- **The state** is `{ values, errors, failure? }`: what was typed, a message
  per field in the team's words, and a failure that isn't about a field. Keep
  the reading and checking pure, in `lib/<form>.ts`, and test it there.
  `request.invalid` from the API maps by location to the same messages.
- **A failure answer hands back what was sent**, read from this same post by
  the form's own reader, and never the previous saved state, even when the
  membership check itself fails. With JavaScript off the page then has no data,
  so each form takes `postTo` and `unloaded` (`components/unloaded.tsx`), with
  the page's `<Problem>` as its stand-in. What a form carries to be drawn
  again only draws it (`lib/opened.ts`): no save, check or API call may use
  it. A form carries it only if its whole post is sure to fit, so count any
  new named control in `lib/post-size.ts`. Call `revalidatePath` only once
  nothing more can fail.
- **React posts a form's state back with every save**, twice with JavaScript
  on. So a site form's state is only `Posted` (`lib/answer.ts`): the part, the
  base and the answer's flags and messages. What the form is drawn from is its
  `Drawing`: a new value it needs goes there. With JavaScript on, the drawing
  comes in the action's reply and `usePartForm` takes it out of the next post.
  The action never reads the state it gets back, and never unpacks one.
- **With JavaScript off, the answer itself carries its drawing** in React's
  state, packed (`lib/pack.ts`), and only if the next post is sure to fit. Never
  cut it, and never raise the limit for it. A saved answer carries none: its
  form opens from the page's new version. A form with no drawing says the typing
  couldn't be kept; it never falls back to the page's values.
- **Never keep anything of a request in a module**, not even by request object:
  one process answers everyone, and Next.js doesn't promise which request an
  object belongs to. `module-state.test.ts` fails on it. Its list of two
  exceptions holds nothing of a request; don't add to it for one.
- **The form** is a client component that holds no token and fetches nothing.
  Fields are uncontrolled, with `defaultValue` from the state. A refused post
  shows an error summary (`role="alert"`, `tabIndex={-1}`, `autoFocus`, and
  an effect that focuses it, since React honours `autoFocus` only on form
  controls) linking to each field; each field gets `aria-invalid` and its
  message through `aria-describedby`.
- **Dropdowns** are `<Select>` inside `<Answered by={state}>`
  (`components/select.tsx`), never a plain `<select>`: React resets a form
  after its action and leaves a plain one on its first choice, which the next
  save then stores. `select.test.tsx` fails on a plain one.
- **Origins.** The proxy refuses a post from any other origin, and sets
  `X-Forwarded-Host` from `STUDIO_ORIGIN`, so Next.js's own action check
  compares against the app's real host even behind a front door.
  `serverActions.allowedOrigins` stays empty: the home server's image is
  built before `STUDIO_ORIGIN` is known. Actions take at most 256 KB.
- **Enter** presses a form's first submit button. A form with more than one
  (save, add rows, save over someone else's) starts with a hidden plain Save.
- **Phone numbers** go through `normalisePhone`: ten digits get `+1`; anything
  else must start with `+`. The page shows the saved value.
- **Phones.** One column, 16px inputs (no zoom on focus), every control and
  label at least 44px tall, `autoComplete="off"` so the browser never fills in
  the team member's own details, and `type`/`inputMode` set for email, phone
  and links.
- **Test it** in `server.test.ts` with `submit()`, which posts the rendered
  form as a browser with JavaScript off does (pass an earlier page's HTML to
  post from a stale tab), and in `check-browser.ts` with JavaScript on and
  off. Add it to the outage cases in `server.test.ts` and `check-outage.ts`.
  Text and a value side by side render with `<!-- -->` between them:
  build a sentence a test looks for as one string.

## Generated forms: the content editor

The site page's content editor (`?part=business`, `?part=page:<slug>`,
`?part=media`) is built from the site file's JSON Schema, never written per
section (ADR 0029). The schema comes from `siteFileSchema` in
`@taban/site-types`, which `make contracts` writes: the team app's image
holds `web/` only, so nothing at runtime reads `contracts/`.

- **A new field or section type** made of known shapes appears with no
  editor code. A new kind of shape fails `lib/site-editor/schema.test.ts`:
  give it a field kind in `schema.ts`, `render.ts`, `read.ts` and
  `components/site-editor/controls.tsx`.
- **A new structure field** (something #36's structure controls or #34's
  uploads own) goes in `STRUCTURE` in `lib/site-editor/parts.ts`, with its
  reason, or the editor offers it. `form.test.ts` fails if a structure path
  has a field, or a content value has none.
- **Names are paths** in the API's location format
  (`pages[0].sections[2].heading`), so a 422 lands on its field. Companions
  use `~`: `~placeholder`, `~mark`, `~note`, `~count`, `~from`.
- **A post is read on top of the version the form was opened from**, through
  names made from the compiled schema only (`readPost`). A field not posted
  keeps the version's value. Never assign by a posted name.
- **Rules that aren't shapes** live in `parts.ts`: `READ_ONLY_ONCE_SAVED`
  (reviews), `CONDITIONS` (no address for a business that only travels),
  `FIXED_LISTS`. Each says why.
- **Test it** over every part of every fixture and valid sample
  (`form.test.ts`: every value shown, no structure, saved unchanged gives the
  same file) and with axe (`controls.test.tsx`).

## Rules every screen keeps

- **Server components by default.** A client component is a small widget
  that never holds a token or fetches data. `src/settings.ts`,
  `src/lib/session.ts`, `src/lib/respond.ts` and `@taban/services` are marked
  `server-only`: importing one into a client component fails the build.
- **URLs from the request only through `safeNext`.** Never put a query value,
  a header or a path into a `Link`, an `href`, a form `action`, a hidden field
  or a redirect without passing it through `safeNext` (`src/lib/safe-next.ts`).
  It is the one place a URL value may become somewhere the app sends someone.
- **Look up by URL values with a `Map`** (or `Object.hasOwn`), never by
  indexing an object: `?x=constructor` finds an inherited property.
- **Bound every input** a handler reads: its body size before parsing, each
  field's length before using it. See `/auth/sign-in`.
- **Settings** come from `settings()`, never `process.env`. A new setting is
  a check in `src/settings.ts` and a line in `.env.example`. None is ever sent
  to the browser: no `NEXT_PUBLIC_`.
- **No third-party host.** The content security policy allows only the app
  itself; no font, script, image or analytics from anywhere else.
- **Never log** a token, a password or an email address.

## Structure controls

The look (`?part=look`), the main button (`?part=action`) and each page's
section list (`?part=sections:<slug>`) are parts too, built by hand in
`lib/structure/` around the content editor's pieces, and saved by
`saveStructure`.

- **Values come from the catalogue**, never a second copy: themes, palettes
  and layouts from `@taban/site-types` and the compiled schema
  (`catalogue.ts`). A choice the catalogue doesn't hold is refused.
- **Contrast is Python's.** A look is checked with `checkThemeContrast`
  (`POST /v1/themes/contrast`) before it is saved; one that fails is a
  choice for the team in the form, never a save, and never changed quietly.
- **A section list posts its shape only**: `~count`, each row's `~from`
  (or `new` with its `~type`), layout and hidden. A saved section's content is
  copied from the version by `from`; a new one is rebuilt from its type
  (`startSection`), and only what can't be a placeholder is read, through
  `readPart`. Every other button changes the form only; Save writes one
  version, with a note naming types and the page's address, never site text.
- **A rule Python doesn't have** (the quote form the main button needs) is
  the team app's own, in `sections.ts`, with its reason. Say so beside it.
- **Test it** in `lib/structure/*.test.ts` over every fixture, with axe in
  `components/structure/structure-form.test.tsx`, in `server.test.ts`
  (`structure controls`) and in `scripts/check-structure.ts`.

## The site preview's frame

A rendered site file is untrusted content in the team app (ADR 0028).

- **It lives in a sandboxed `<iframe>`**, `sandbox={PREVIEW_SANDBOX}`
  (`allow-scripts allow-top-navigation-by-user-activation`). **Never add
  `allow-same-origin`**, `allow-popups` or `allow-forms`: the frame's unique
  origin is what keeps the session out of its requests.
- **Its route is in the Pages Router** because App Router route handlers get
  React's server build, which can't run `@taban/sections`. It answers GET and
  HEAD only, and calls `requireMemberApi(req.headers)` first: the proxy's
  token only, never the cookie, checked by the API. `routes.test.ts` fails on
  any other file under `src/pages/`. Move it back once the sections render in
  the App Router.
- **Its headers are its own**: `applyPreviewHeaders()` in `lib/headers.ts`,
  called by the proxy for the frame's path (`isPreviewFrame`) and by the route
  on every answer. The policy allows the hero video script by its hash
  (`HERO_VIDEO_SCRIPT_HASH`, held to the script by a test), inline styles,
  and `data:` images, fonts and media; nothing may be fetched.
- **It renders through `lib/render-preview.ts`**: preview mode, the frame's
  links (`frame` in the render context), stand-in media and inlined fonts.
  Only the frame route imports it, and only it imports `@taban/sections`.
- Media from task 2.5 come through URLs that carry their own authorisation
  (the frame sends no session), and the frame policy then names the app's
  origin for `img-src` and `media-src`.
- **The page around it keeps itself current** with `LiveVersion`, a small
  client widget that polls `/sites/[siteId]/current` (`lib/live-version.ts`
  holds the timing) and calls `router.refresh()`. Without JavaScript, the page
  offers a reload link.
- Test it in `server.test.ts` (exact headers on every status) and in
  `check-browser.ts`, whose `check-preview.ts` reaches into the frame through
  DevTools: every link clicked, and script run inside it.

## Accessibility

- Every field has a `<label>`. Errors go in a `role="alert"` region; on a page
  that reports an error after a post, give it `tabIndex={-1}` and `autoFocus`,
  as the login page does.
- One `<h1>` per page, and landmarks: the `(team)` layout gives `header`,
  `nav` and `main`.
- Everything works by keyboard alone, with a visible focus outline (from
  `globals.css`).
- Nothing scrolls sideways from 320px up: use `minmax(0, 1fr)`,
  `overflow-wrap: anywhere` (already global), and no fixed widths.
- Light theme only, with the colours in `globals.css`.

## Tests

- **Unit** (`*.test.ts` beside the code): services mapping, pure helpers.
  Render a server component with `renderToStaticMarkup` when it has logic.
- **The built-server test** (`src/server.test.ts`) builds the app and runs it
  against the real API and the fake Supabase Auth over HTTP. For a new screen,
  add:
  - signed in: it renders with its data;
  - each failure it can meet;
  - for a handler: refused from another origin. The walk already covers that
    for every route.

  The signed-out walk, the non-member walk and the headers already cover every
  new route; run them, don't copy them.
- **axe**: add the page to the jsdom axe test in `src/server.test.ts`, and to
  `scripts/check-browser.ts` for contrast.
- **The real browser**: `make check-studio-browser` (needs Chrome). Run it
  after any change to a page's layout or flow.
- **By hand**: `make studio-local` runs the team app against the test API and
  a fake Supabase Auth, on 127.0.0.1 only, and prints fictional accounts to
  sign in with. It needs no `.env` value. Never point the team app or the API
  at the fake any other way: their settings refuse plain-http Supabase outside
  loopback and the `local` and `test` environments.

## Checklist

- [ ] Page or handler under `src/app/(team)/`, linked from the navigation area
- [ ] A form posts to an action in `actions.ts`: `requireMember()` first, fields bounded, nothing logged
- [ ] `await requireMember()` first; `<Problem>` for the failures it hands back
- [ ] Data through `@taban/services`, built per request; nothing cached or shared
- [ ] No `loading.tsx`; client components only for small widgets
- [ ] Every URL value through `safeNext`; lookups by URL value via a `Map`
- [ ] Inputs bounded before use; nothing logged that identifies anyone
- [ ] Labels, one `h1`, `role="alert"` errors, keyboard and 320px checked
- [ ] Tests added to `src/server.test.ts`; axe covers the page
- [ ] `make check` passes; `make check-studio-browser` passes
