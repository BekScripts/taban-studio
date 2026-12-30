# 0028. The site preview: a sandboxed frame with its own policy

- Status: Accepted
- Date: 2026-12-30
- Decided in the task 2.6 plan review (issue #35), with the rendering route
  changed after its spike

## Context

From task 2.6 the team shapes every site while looking at it, often with
the client beside them, so the team app shows a site as it will be
published, at phone, tablet and desktop widths, and keeps the view current
as new versions are saved.

The site is drawn from a site file, and a site file is untrusted content in
the team app: later it is written by the AI, edited by hand and saved through
the API. The section library escapes every value (ADR 0010), but the team
app holds the session, the team's pages and a path to the API, so the
preview must hold even if escaping ever failed.

Three facts shaped the design:

- **The section library can't render in an App Router route handler.**
  Next.js 16 compiles every `route.ts` against React's server build, which has
  no `createContext` (the sections' render state) and refuses
  `react-dom/server`. `next build` fails. A Pages Router API route gets the
  ordinary React and builds; the spike rendered a fixture page in about 7 ms,
  and its standalone build carried everything it needed with no change under
  `deploy/`.
- **A frame sandboxed without `allow-same-origin` is an origin of its own.**
  Its requests are cross-site to the team app, so the browser sends them
  without the `SameSite=Lax` session cookie: nothing in the frame can make a
  signed-in request, but it can't fetch fonts or media from a protected route
  either, and a font request is a CORS one.
- **Media have no files yet** (task 2.5, #34), and a published site loads
  only its own files (ADR 0012, ADR 0016).

## Decision

**The preview is an `<iframe>` on the site's page (`/sites/[siteId]`) whose
`src` is the frame route**, `/api/sites/{siteId}/frame/{versionId}?page=…&width=…`.
The route renders one page of one version with `renderPage` in preview mode
(placeholders flagged), on the team app's server, from the version the API
returns: the web side never decides a file is valid.

**The frame route is the team app's only Pages Router route**, because of
React's server build in App Router route handlers. It answers GET and HEAD
only. Its first call is `requireMemberApi()`, which takes the token only from
the header the proxy sets once it has checked the session, and asks the API
who it belongs to, as `requireMember()` does. `routes.test.ts` fails on any
other file under `src/pages/`. **It should move back to the App Router once
the sections can render there.**

**The sandbox is `allow-scripts allow-top-navigation-by-user-activation`,
and never `allow-same-origin`.**

- `allow-scripts`, so the hero video script (ADR 0015) runs as it will on
  the published site. It is the only script the frame's policy allows.
- `allow-top-navigation-by-user-activation`, so that clicking one of the
  site's own page links moves the team app's tab to the preview of that page.
  In the frame, `renderPage` writes those links with `target="_top"`, links
  within the page with `target="_self"`, and `<base target="_blank">`: every
  other link (another site, a phone number, a booking page) opens a new
  window, which the sandbox refuses without `allow-popups`. A click in the
  preview never leaves for another host.
- No `allow-forms`, `allow-popups`, `allow-modals` or `allow-downloads`.

**The frame has a content security policy of its own**, on every answer,
from the proxy (by path) and from the route, built by one function
(`previewPolicy()` in `headers.ts`):

```
default-src 'none'; script-src 'sha256-<the hero video script>';
style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:;
form-action 'none'; base-uri 'none'; object-src 'none';
frame-ancestors 'self'; sandbox allow-scripts allow-top-navigation-by-user-activation
```

Inline styles are allowed because the page's `<style>` slots and the booking
panel's `srcdoc`, which inherits the policy, need them; CSS can send nothing
anywhere when nothing may be fetched. The `sandbox` directive sandboxes the
page even when the frame route is opened on its own. The team app's own
policy is unchanged but for writing out `frame-src 'self'`.

**Fonts are inlined as `data:` URLs**, the same files and `@font-face` rules
as the published site, so the frame asks no one for them. **Media are
stand-ins** until task 2.5: each image a labelled `data:` SVG at its stored
size, each video an empty source behind such a poster (`standInMedia`).

**The preview stays current by polling.** A small client widget asks
`/sites/[siteId]/current` every 5 seconds while the tab is visible (the
newest version is the current one: every save, a restore included, is a new
version), backs off to a minute after failures, stops when the session ends,
and has the server draw the page again when the version changes. Without
JavaScript the page says so and offers "Check for a newer version".

**Media from task 2.5 will come through signed URLs.** The frame route,
behind the membership check, will give `resolveMedia` and `resolveVideo`
short-lived URLs that carry their own authorisation, since the frame sends no
session; served with `Cross-Origin-Resource-Policy: cross-origin`, captions
with CORS, and the frame policy's `img-src` and `media-src` widened to the
app's own origin. That is a route outside the session lists, so #34 decides
its secret, expiry and headers in its own plan and ADR.

## Alternatives considered

- **Rendering in an App Router route handler**, the plan's first choice: it
  doesn't build, for the reason above.
- **Loading the sections unbundled through their JSX loader**, from a route
  handler or a child process: it needs TypeScript in the running server and a
  change to the team app's image (`deploy/studio.Dockerfile`).
- **`srcdoc` instead of a route**: the frame would inherit the team app's
  policy, nonce and all, and the page around it would carry the whole site
  and redraw it on every update.
- **`allow-same-origin`**, or no sandbox: a script in a site file, if
  escaping failed, would run as the team app.
- **Fonts from a team app route**: the frame's requests carry no session,
  and a font request from a unique origin needs CORS on a public route.
- **Server-sent events** instead of polling: the server would still have to
  learn of a save, by polling the database or a new streaming route through
  Postgres `LISTEN`, and the stream would have to cross the proxy, Next.js and
  the front door and outlive an access token, to gain at most 5 seconds. It
  can replace the widget's polling later and nothing else.
- **A meta refresh** with JavaScript off: it would reload the page on a
  timer, losing a chosen file and the frame's scroll.

## Consequences

- Nothing in a site file can reach the team app's cookies, storage, pages or
  API from the preview: `make check-studio-browser` runs script inside the
  frame and checks each, and with the frame's policy switched off checks its
  requests to the app carry no session cookie.
- The preview asks no other host for anything, a click included:
  `make check-studio-browser` clicks every link on every fixture page in the
  frame.
- A second router in the team app, for one file, with a check of its own.
  `bundlePagesRouterDependencies` makes the Pages Router bundle its
  dependencies as the App Router does, so `server-only` is the empty module
  there too.
- The sections find their stylesheet and font files on disk when they render
  (`fontFilePath` asks Node's `createRequire` at run time, so a bundler leaves
  it alone), and `next.config.ts` tells the standalone build to carry them.
- A frame load carries its fonts, up to about 110 KB of base64, and the
  frame's scroll goes back to the top when a newer version arrives.
- An open preview asks the team app every 5 seconds while visible, about
  1 KB each, and the team app asks the API twice per question
  (the member, and the newest version): for five open previews, about two API
  requests a second, each a primary-key read.
- A preview whose session ended shows the browser's own refusal: the proxy
  sends it to `/login`, which may not be framed. The widget says to reload.
