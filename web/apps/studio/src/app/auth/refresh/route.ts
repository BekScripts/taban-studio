/**
 * `GET /auth/refresh?next=…`: refresh the session once, then go back.
 *
 * A page render cannot save a new session, so when the API says a page's
 * token has expired, the page sends the visitor here. The session is
 * refreshed once and saved, a short-lived marker cookie is set, and the
 * visitor returns to the page, which tries once more. If the API says the
 * token expired again, the marker sends them to sign in instead of back here.
 *
 * Needs a session, not membership.
 */
import type { NextRequest, NextResponse } from "next/server";

import { nonceFrom } from "../../../lib/headers.ts";
import { redirectTo, setCookies, unavailablePage } from "../../../lib/http.ts";
import { REFRESHED_COOKIE } from "../../../lib/routes.ts";
import { safeNext } from "../../../lib/safe-next.ts";
import { cookieOptions, refreshSession } from "../../../lib/session.ts";
import { settings } from "../../../settings.ts";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  const state = await refreshSession(request.cookies.getAll(), settings());
  switch (state.kind) {
    case "signed-in": {
      const response = redirectTo(next);
      setCookies(response, state.writes);
      response.cookies.set(REFRESHED_COOKIE, "1", {
        ...cookieOptions(false),
        maxAge: 30,
      });
      return response;
    }
    case "ended": {
      const response = redirectTo(
        `/login?ended=1&next=${encodeURIComponent(next)}`,
      );
      setCookies(response, state.writes);
      return response;
    }
    case "signed-out":
      return redirectTo(`/login?next=${encodeURIComponent(next)}`);
    case "unavailable":
      return unavailablePage(next, nonceFrom(request.headers));
  }
}
