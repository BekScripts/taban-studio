/**
 * `requireMember()`: every protected page and route handler calls it first.
 *
 * It asks the API who the request's token belongs to (`GET /v1/me`). The API
 * is the real gate: the proxy only turns away requests without a session, and
 * Next.js does not treat the proxy as an authorization boundary. A page that
 * renders without calling this is unguarded if the proxy is ever skipped, so
 * a test fails if any protected page or handler does not call it.
 *
 * It is wrapped in React's `cache()`, so the layout and the page share one API
 * call per request; nothing is shared between requests.
 */
import "server-only";

import { createServices } from "@solise/services";
import type { Me } from "@solise/services";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { settings } from "../settings.ts";

import { settle } from "./respond.ts";
import type { ShownFailure } from "./respond.ts";
import { PATH_HEADER, REFRESHED_COOKIE, TOKEN_HEADER } from "./routes.ts";
import { safeNext } from "./safe-next.ts";
import { accessToken, hasSession } from "./session.ts";

/** What a protected page gets: the member, or a failure to show. */
export type Gate =
  | { readonly ok: true; readonly member: Me; readonly path: string }
  | {
      readonly ok: false;
      readonly failure: ShownFailure;
      readonly path: string;
    };

/**
 * Returns the signed-in team member, or redirects.
 *
 * With no session it redirects to sign in and renders nothing. A refused
 * token, an expired one that can't be refreshed, or someone not on the team
 * redirect too. An outage or an API error comes back for the page to show.
 */
export const requireMember = cache(async (): Promise<Gate> => {
  const jar = await cookies();
  const request = await headers();
  const path = safeNext(request.get(PATH_HEADER));
  // The token the proxy just verified; the cookies only if the proxy was skipped.
  const verified = request.get(TOKEN_HEADER) ?? "";
  const list = jar.getAll();
  if (!hasSession(list)) redirect(`/login?next=${encodeURIComponent(path)}`);
  const current = settings();
  const services = createServices({
    apiUrl: current.apiUrl,
    tokens: {
      token: () =>
        verified === ""
          ? accessToken(list, current)
          : Promise.resolve(verified),
    },
  });
  const outcome = await services.getMe();
  if (outcome.ok) return { ok: true, member: outcome.data, path };
  const failure = settle(outcome.failure, path, jar.has(REFRESHED_COOKIE));
  return { ok: false, failure, path };
});
