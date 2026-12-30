# 0026. Team app forms post to server actions, and answer only the app's own origin

- Status: Accepted
- Date: 2026-12-30

## Context

Until task 2.4 the team app had one form, sign-in, which posts to a route
handler that redirects. The intake form is long and filled in on a phone,
sitting next to a client. When a save is refused (a field at fault, or
someone else saved first) everything typed must come back, with JavaScript
on or off, and without putting client data in a URL or a cookie. A route
handler can only redirect, so it has nowhere to put what was typed.

Next.js refuses a server action whose `Origin` host isn't the host it is
told it is (`X-Forwarded-Host`, else `Host`), unless the host is in
`serverActions.allowedOrigins`. On the home server the team app is reached
through Tailscale Serve, which forwards to `studio.taban.internal:3000`
(ADR 0024), so the `Host` it sees isn't the browser's. The image is built
with no settings (ADR 0023), and a standalone build fixes `next.config`,
`allowedOrigins` included, when it is built: before `STUDIO_ORIGIN` is known.

## Decision

**Forms post to server actions through `useActionState`.** React posts the
form and renders the page again with what the action returns, with or
without JavaScript, so a refused post comes back with what was typed. The
form is a client component, larger than the small widgets ADR 0020 had in
mind, but it holds no token and fetches nothing: the action runs on the
server.

**Every action** lives in an `actions.ts` beside its page, starts with
`"use server"`, calls `requireMember()` before anything else, bounds every
field before it reaches the API, and logs nothing. `routes.test.ts` fails on
any of these, and on `"use server"` anywhere else. Actions take at most
256 KB.

**A save that works answers with the form at the new version; it doesn't
redirect.** React matches an action's answer to the form that posted it by
its place in the page, so the form keeps one identity: a form remounted under
a new key would drop a refused save's answer, and the typed form with it.

**The proxy tells Next.js the app's own host.** The proxy already refuses
every write whose `Origin` isn't `STUDIO_ORIGIN` (ADR 0020). It also sets
`X-Forwarded-Host` to `STUDIO_ORIGIN`'s host on every request it forwards,
replacing any a caller sent, so Next.js's own check accepts exactly that
host. `serverActions.allowedOrigins` stays empty. The two checks enforce one
rule, read when the server starts. Even if the proxy were skipped, the attack
both guard against comes from a browser on another site, which can't set
`X-Forwarded-Host`; and a caller that isn't a browser has no session cookie.

## Alternatives considered

- **Route handlers that redirect, with the typed form in the URL or a
  cookie.** Client data in a URL ends up in logs and history; a cookie holds
  4 KB, too little for an intake, and lingers.
- **A short-lived server-side store for a refused form.** Client data shared
  across requests, which the team app never does.
- **Rendering HTML from a route handler on failure.** It would bypass the
  layout, the nonce and the page's own code.
- **`allowedOrigins` from `STUDIO_ORIGIN` at build time.** The image would be
  built for one origin, against ADR 0023's rule that nothing is read at
  build time, and `next start` in tests would behave differently from the
  image.
- **A redirect after each successful save.** Cleaner history, but with
  JavaScript on the form would keep its old answer across the redirect, and
  keying it on the version to avoid that loses a refused save's answer
  without JavaScript.

## Consequences

- The `studio-screen` skill's Forms section is the procedure;
  `/clients/new` and the intake form are the worked examples.
- Refreshing after a save offers to post again. That post is based on the
  old version, so it is refused as stale, and nothing is overwritten.
- `server.test.ts` posts forms as a browser with JavaScript off does, and
  `check-browser.ts` runs them with JavaScript on and off. `make stack-check`
  posts one through the front door, from the app's origin and from another.
- Pressing Enter in a form presses its first submit button, so a form with
  more than one starts with a hidden plain Save.
