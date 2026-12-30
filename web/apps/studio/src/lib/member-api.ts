/**
 * `requireMemberApi(req)`: the membership check of the one Pages Router
 * route, the site preview's frame (`src/pages/api/`).
 *
 * `requireMember()` can't run there: it needs `next/headers` and React's
 * `cache()`, which only the App Router has. This is the same check. It takes
 * the access token only from the header the proxy sets once it has checked
 * (and, if need be, refreshed) the session, never from the cookie: the proxy
 * is the one place a cookie becomes a token. Then it asks the API who the
 * token belongs to (`GET /v1/me`); the API is the gate. A test fails if the
 * route does not call this first.
 */
import "server-only";

import { createServices } from "@taban/services";
import type { Me, Services } from "@taban/services";

import { settings } from "../settings.ts";

import { TOKEN_HEADER } from "./routes.ts";

/** What the frame route gets: the member and their services, or why not. */
export type ApiGate =
  | { readonly ok: true; readonly member: Me; readonly services: Services }
  | {
      readonly ok: false;
      /**
       * `signed-out`: no token, a refused one, or someone not on the team.
       * `unavailable`: the API couldn't say.
       */
      readonly reason: "signed-out" | "unavailable";
    };

/**
 * Checks that the request comes from a signed-in team member.
 *
 * @param headers The request's headers, as Node gives them.
 * @returns The member and the services built with their token, or a reason.
 */
export async function requireMemberApi(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): Promise<ApiGate> {
  const value = headers[TOKEN_HEADER];
  const token = typeof value === "string" ? value : "";
  if (token === "") return { ok: false, reason: "signed-out" };
  const services = createServices({
    apiUrl: settings().apiUrl,
    tokens: { token: () => Promise.resolve(token) },
  });
  const outcome = await services.getMe();
  if (outcome.ok) return { ok: true, member: outcome.data, services };
  switch (outcome.failure.kind) {
    case "session-expired":
    case "sign-in":
    case "not-on-team":
      return { ok: false, reason: "signed-out" };
    default:
      return { ok: false, reason: "unavailable" };
  }
}
