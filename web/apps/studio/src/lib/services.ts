/**
 * `teamServices()`: the API services for this request, as the signed-in user.
 *
 * Built once per request with React's `cache()`, so `requireMember()`, the
 * layout, the page and an action share one set; nothing is shared between
 * requests. The token is the one the proxy has just verified, or the session
 * cookie's if the proxy was skipped. Call `requireMember()` first: this
 * doesn't check that anyone is signed in.
 */
import "server-only";

import { createServices } from "@taban/services";
import type { Failure, Services } from "@taban/services";
import { cookies, headers } from "next/headers";
import { cache } from "react";

import { settings } from "../settings.ts";

import { settle } from "./respond.ts";
import type { ShownFailure } from "./respond.ts";
import { REFRESHED_COOKIE, TOKEN_HEADER } from "./routes.ts";
import { accessToken } from "./session.ts";

export const teamServices = cache(async (): Promise<Services> => {
  const list = (await cookies()).getAll();
  const verified = (await headers()).get(TOKEN_HEADER) ?? "";
  const current = settings();
  return createServices({
    apiUrl: current.apiUrl,
    tokens: {
      token: () =>
        verified === ""
          ? accessToken(list, current)
          : Promise.resolve(verified),
    },
  });
});

/**
 * Redirects for a failure about the session, or hands back the failure for
 * the page to show with `<Problem>`. See `settle`.
 *
 * @param path The page's own path, from the gate.
 */
export async function shown(
  failure: Failure,
  path: string,
): Promise<ShownFailure> {
  return settle(failure, path, (await cookies()).has(REFRESHED_COOKIE));
}
