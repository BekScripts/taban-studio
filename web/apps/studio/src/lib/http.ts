/**
 * Responses the proxy and the sign-in route handlers send.
 */
import "server-only";

import { NextResponse } from "next/server";

import { settings } from "../settings.ts";

import { safeNext } from "./safe-next.ts";
import { cookieOptions } from "./session.ts";
import type { CookieWrite } from "./session.ts";

/**
 * A redirect to a path inside the app, built on the configured origin, never
 * on the request's `Host` header.
 */
export function redirectTo(
  path: string,
  status: 303 | 307 = 303,
): NextResponse {
  return NextResponse.redirect(new URL(path, settings().origin), status);
}

/** Sets cookies with this app's flags forced on, whatever was asked for. */
export function setCookies(
  response: NextResponse,
  writes: readonly CookieWrite[],
): void {
  for (const write of writes) {
    response.cookies.set(
      write.name,
      write.value,
      cookieOptions(write.value === ""),
    );
  }
}

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * The 503 page for a Supabase outage. The visitor stays signed in, and
 * "Try again" returns to the page they asked for. "Sign in again" is the way
 * out for a session cookie that can never be checked, such as a forged one.
 */
export function unavailablePage(here: string, nonce: string): NextResponse {
  const retry = safeNext(here).replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Sign-in checks unavailable · Taban Studio</title>
<style nonce="${nonce}">body{font-family:system-ui,sans-serif;margin:0;padding:2rem 1rem;color:#1b1f1e;background:#f7f5f0;line-height:1.5}main{max-width:32rem;margin:0 auto}[role=alert]{padding:12px 16px;border-left:4px solid #b3261e;background:#fbeae7}a{color:#0f5e5b}[role=alert]+p a{display:inline-flex;align-items:center;min-height:44px}a:focus-visible{outline:3px solid #0f5e5b;outline-offset:2px}@media (min-width:768px){[role=alert]+p a{min-height:32px}}</style>
</head>
<body>
<main>
<h1>We can't check your sign-in right now</h1>
<p role="alert">Supabase, which checks sign-ins, isn't answering. You're still signed in. Try again in a moment.</p>
<p><a href="${retry}">Try again</a></p>
<p>If this keeps happening, <a href="/login">sign in again</a>.</p>
</main>
</body>
</html>`;
  return new NextResponse(html, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Retry-After": "5" },
  });
}
