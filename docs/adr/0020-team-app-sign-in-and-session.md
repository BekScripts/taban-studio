# 0020. The team app's sign-in and session: on the server, in httpOnly cookies

- Status: Accepted
- Date: 2026-12-18

## Context

The team app (task 2.2) is where the Solise team signs in, and later creates
clients and shapes their sites. It sits in front of the API, whose sign-in
design ADR 0018 records: every request carries a Supabase access token, and
the API checks it and the team list. This record settles the browser side:

1. Who talks to Supabase and to the API: the browser, or the Next.js server.
2. Where the session is kept, and how it is refreshed and ended.
3. How "a signed-out visitor sees nothing but the login page" is enforced.
4. What happens when Supabase can't be reached.

Every later screen (2.4 to 2.9) inherits the answers.

## Decision

**The browser talks only to the team app.** The Next.js server signs in with
Supabase, refreshes and ends sessions, and calls the API through
`@solise/services`. There is no Supabase client in the browser, no
`NEXT_PUBLIC_` setting, and no CORS in the API; the content security policy
says `connect-src 'self'`.

**The session lives in `httpOnly` cookies.** `@supabase/ssr` keeps Supabase's
session (access and refresh token) in `__Host-solise-session` cookies, in
chunks. The team app forces every flag on every write, in its own `setAll`:
`HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain`, 7 days. It does not
use `cookieOptions` for this, because `@supabase/ssr` 0.12.7 replaces `maxAge`
with its 400-day default. Supabase's own refresh-token settings end a session
sooner; the cookie only caps it.

**Signing in and out are plain form posts** to route handlers
(`/auth/sign-in`, `/auth/sign-out`). They work by keyboard and with JavaScript
off, and they are tested over plain HTTP. The sign-in form is bounded: a body
over 16 KiB gets 413 unparsed, and an email over 320 characters or a password
over 1,024 is refused without asking Supabase. Where to go afterwards passes
only through `safeNext`, the one place a value from a URL may become a link or
a redirect. It refuses anything that could leave the app, including dot
segments and doubled slashes that normalise into `//host`. Sign-out revokes
this device's session at Supabase (`scope: local`), deletes the cookies by
name, and sends `Clear-Site-Data: "cache"`. It does not send `"cookies"`,
which would clear every cookie of the site, on localhost every local app.

**The proxy is a convenience; the API is the gate.** `src/proxy.ts` runs
before every request but Next.js's static files. It:

- refuses every request other than GET and HEAD whose `Origin` is not
  `STUDIO_ORIGIN`, a missing one included (403), the app's protection against
  cross-site posts;
- sends a request without a session to `/login` (or 401 for non-GET);
- refreshes a session within 90 seconds of expiry and verifies its token
  against the published keys;
- hands the page render the token it verified, in an internal header it
  deletes from every incoming request, so a render asks Supabase nothing;
- sets a fresh content security policy nonce and the security headers.

Next.js does not treat the proxy as an authorization boundary, and does not
re-run a layout between the pages under it. So every protected page and route
handler calls `requireMember()` itself, behind React's `cache()`. It asks the
API who the token belongs to (`GET /v1/me`), and the API checks the team on
every request (ADR 0018).

**`Referrer-Policy: same-origin`, not `no-referrer`.** With `no-referrer`,
browsers send `Origin: null` on a document's own form posts, and the origin
check refused every sign-in. The real-browser check (`make
check-studio-browser`) found this.

**A Supabase outage never signs anyone out.** Only a definite answer about
the session ends it: a 4xx other than 408 and 429. A network failure, a
timeout, a 408, a 429 or a 5xx keeps the cookies and shows a 503 page, "We
can't check your sign-in right now", with "Try again" and "Sign in again".

- Every call to Supabase within one request shares one 5-second deadline.
- auth-js retries every 5xx, a 500 included, for up to 30 seconds. So once the
  deadline passes, the deadline's fetch answers every further call with a 408,
  which auth-js does not retry.
- Calls to the API have a 10-second deadline.
- Both deadlines are plain timers raced against the send. Node holds
  `AbortSignal.timeout` and a `Request`'s own signal only weakly, and a
  deadline built on them alone never fired in the tests.

The domain model stays `Teammate` (ADR 0018). Every client is built per
request; nothing user-specific is shared between requests, and no API call is
cached.

## Limits

Accepted for an internal tool used by a handful of people:

- **Supabase sees the Next.js server's address, not the visitor's.** Its
  sign-in rate limit is one bucket for everyone. Per-visitor limiting belongs
  with hosting.
- **The design needs a real Node.js server.** The proxy, the route handlers
  and server rendering run there; the team app cannot be a static export.
- **Uploads through a route handler may meet a host's body limit.** Task 2.5
  decides between streaming through the team app and signed upload URLs to
  Supabase Storage.
- **Local sign-in needs Chrome or Firefox.** Safari refuses `Secure` cookies on
  `http://localhost`. The app must be opened at exactly `STUDIO_ORIGIN`:
  `localhost` and `127.0.0.1` are different origins.
- **A sign-out that can't reach Supabase** still deletes the cookies, but leaves
  the refresh token valid at Supabase until it expires.
- **After sign-out, a copy of the old cookie works until its access token
  expires** (an hour by default). Its refresh token is revoked, so it can't be
  renewed. This is ADR 0018's limit, seen from the browser.
- **A revoked or reused refresh token ends the session when the access token
  expires**, not at once. When a refresh is refused while the access token is
  still valid, auth-js keeps the session until that token expires.
- **During an outage, a request whose token is still valid but due a refresh
  waits about 5 seconds and then succeeds.** Nobody is signed out.
- **The source-level guard is a tripwire.** A test fails if a protected page or
  handler does not contain `await requireMember()`, but it is a text match. The
  API, which checks every token and the team, is the gate.
- **The proxy is a convenience, not the gate.** A bypass of it would still meet
  `requireMember()` and the API.

## Alternatives considered

**The browser calling the API directly.** `@supabase/ssr`'s browser client
keeps tokens in cookies that scripts can read, so an injected script could
steal a refresh token and act as the user for days. The API would also need
a CORS allowlist, and the browser would talk to three hosts. In exchange there
would be one hop fewer. For an internal app making small requests, the hop is
cheap and the exposure is not.

**Session in browser storage.** The server could not know who is asking
before sending protected HTML, and any script could read the tokens.

**Server actions for sign-in and sign-out.** Next.js checks their origin
itself, but they are harder to test over plain HTTP, and the error state is
held in client JavaScript. Plain form posts work without JavaScript.

**Calling Supabase's REST endpoints by hand, without its client.** That means
fewer dependencies, but hand-written session cookies, chunking and refresh
logic: security-sensitive code that `@supabase/ssr` already maintains.

**The proxy checking team membership.** It would cost an API call on every
request, prefetches included, and would still not make the proxy a boundary
Next.js guarantees. Each page asking the API is what holds.

**Signing out globally.** `scope: global` would end the user's sessions on
every device; a team member signing out of one laptop shouldn't.

## Consequences

- A screen gets its data in a server component through `@solise/services`,
  after `requireMember()`; client components are small widgets that never
  hold a token. The `studio-screen` skill describes it.
- The team app has two gates and one tripwire: the proxy, `requireMember()`
  with the API behind it, and the source-level test.
- Every sign-in change is tested against a fake Supabase Auth that rotates
  refresh tokens as Supabase does, with the real client libraries.
- `make check` builds the team app (the built-server test allows two minutes
  for it). `make check-studio-browser` needs Chrome.
- `@supabase/ssr` is pre-1.0 and pinned exactly. Its cookie defaults, and
  auth-js's retry and session-keeping rules, are behaviour this design relies
  on; an upgrade re-runs both checks.

Addendum, 2026-12-20 (task 2.2b; the decision above is unchanged): local
sign-in goes through the same fake Supabase Auth, with fictional accounts, in
`make studio-local`, on 127.0.0.1 only; a real Supabase project is first used
on the home server (task 2.3b).
