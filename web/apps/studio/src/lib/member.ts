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

import type { Me } from "@taban/services";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import type { ShownFailure } from "./respond.ts";
import { PATH_HEADER } from "./routes.ts";
import { safeNext } from "./safe-next.ts";
import { shown, teamServices } from "./services.ts";
import { hasSession } from "./session.ts";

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
  const path = safeNext((await headers()).get(PATH_HEADER));
  if (!hasSession((await cookies()).getAll())) {
    redirect(`/login?next=${encodeURIComponent(path)}`);
  }
  const outcome = await (await teamServices()).getMe();
  if (outcome.ok) return { ok: true, member: outcome.data, path };
  return { ok: false, failure: await shown(outcome.failure, path), path };
});
