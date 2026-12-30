/**
 * The proxy: runs before every request except Next.js's static files.
 *
 * It is a convenience, not the gate (ADR 0020): every protected page and
 * route handler checks membership itself with `requireMember()`, and the API
 * checks every token. What it does:
 *
 * 1. Refuses any request other than GET and HEAD whose `Origin` is not the
 *    team app's own (a missing one counts as foreign): 403. This is the app's
 *    protection against cross-site form posts; handlers do not repeat it.
 * 2. Outside the public paths, finds the session, refreshing it when its
 *    access token is within 90 seconds of expiry. No session: GET and HEAD go
 *    to `/login`, anything else gets 401. A session Supabase refuses: the
 *    cookies are deleted and the visitor goes to `/login?ended=1`. Supabase
 *    unreachable: 503, the cookies kept.
 * 3. Sets the security headers, with a fresh content security policy nonce
 *    that Next.js stamps on its own scripts; on the site preview's frame, the
 *    frame's own policy instead.
 * 4. Tells Next.js the app's own host in `X-Forwarded-Host`, replacing any a
 *    caller sent. Next.js refuses a server action whose `Origin` host isn't
 *    that host: the same rule as step 1, checked a second time. Behind a
 *    front door that forwards to another name, the `Host` Next.js sees isn't
 *    the browser's, so it can't be compared with; `STUDIO_ORIGIN` is a
 *    setting read when the server starts, and `serverActions.allowedOrigins`
 *    is fixed when the app is built (ADR 0026).
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  applyPreviewHeaders,
  applySecurityHeaders,
  contentSecurityPolicy,
  makeNonce,
} from "./lib/headers.ts";
import type { PolicyOptions } from "./lib/headers.ts";
import { redirectTo, setCookies, unavailablePage } from "./lib/http.ts";
import {
  isPreviewFrame,
  PATH_HEADER,
  PUBLIC_PATHS,
  TOKEN_HEADER,
} from "./lib/routes.ts";
import { safeNext } from "./lib/safe-next.ts";
import { checkSession } from "./lib/session.ts";
import type { CookieWrite } from "./lib/session.ts";
import { settings } from "./settings.ts";

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const current = settings();
  const nonce = makeNonce();
  const policy: PolicyOptions = {
    development: current.development,
    https: current.origin.startsWith("https:"),
  };
  // The preview frame holds a rendered site file: it gets its own policy,
  // which sandboxes it, on every answer, a refusal or a redirect included.
  const framed = isPreviewFrame(request.nextUrl.pathname);
  const finish = (response: NextResponse): NextResponse => {
    if (framed) applyPreviewHeaders(response.headers);
    else applySecurityHeaders(response.headers, nonce, policy);
    return response;
  };
  const read = request.method === "GET" || request.method === "HEAD";
  if (!read && request.headers.get("origin") !== current.origin) {
    return finish(
      new NextResponse(
        "This request's origin doesn't match the team app's configured origin (STUDIO_ORIGIN).\n",
        {
          status: 403,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
      ),
    );
  }

  const path = request.nextUrl.pathname;
  const here = safeNext(path + request.nextUrl.search);
  let writes: readonly CookieWrite[] = [];
  let token = "";
  if (!PUBLIC_PATHS.has(path)) {
    const state = await checkSession(request.cookies.getAll(), current);
    switch (state.kind) {
      case "unavailable":
        return finish(unavailablePage(here, nonce));
      case "ended": {
        const response = redirectTo(
          `/login?ended=1&next=${encodeURIComponent(here)}`,
        );
        setCookies(response, state.writes);
        return finish(response);
      }
      case "signed-out":
        return finish(
          read
            ? redirectTo(`/login?next=${encodeURIComponent(here)}`, 307)
            : new NextResponse(null, { status: 401 }),
        );
      case "signed-in":
        writes = state.writes;
        token = state.accessToken;
    }
  }

  const forwarded = new Headers(request.headers);
  // Next.js reads the nonce from the policy on the request.
  forwarded.set(
    "Content-Security-Policy",
    contentSecurityPolicy(nonce, policy),
  );
  forwarded.set(PATH_HEADER, here);
  forwarded.set("x-forwarded-host", new URL(current.origin).host);
  // Only the proxy may set these; never pass on a caller's own.
  forwarded.delete("x-middleware-subrequest");
  forwarded.delete(TOKEN_HEADER);
  if (token !== "") forwarded.set(TOKEN_HEADER, token);
  if (writes.length > 0) {
    for (const write of writes) request.cookies.set(write.name, write.value);
    forwarded.set("cookie", request.cookies.toString());
  }
  const response = NextResponse.next({ request: { headers: forwarded } });
  setCookies(response, writes);
  return finish(response);
}

export const config = {
  // Every path but Next.js's hashed static files.
  matcher: ["/((?!_next/static/).*)"],
};
