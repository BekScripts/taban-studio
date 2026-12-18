/**
 * The one place a service `Failure` becomes what the user sees.
 *
 * Failures about who is signed in become redirects, before anything renders.
 * The rest come back for the page to show with `<Problem>`: sign-in checks
 * unavailable, an internal error with its request id, the API unreachable, or
 * a problem the screen handles itself.
 */
import "server-only";

import type { Failure } from "@solise/services";
import { redirect } from "next/navigation";

import { safeNext } from "./safe-next.ts";

/** The failures a page renders; the others have already redirected. */
export type ShownFailure = Exclude<
  Failure,
  { kind: "session-expired" } | { kind: "sign-in" } | { kind: "not-on-team" }
>;

/**
 * Redirects for a failure about the session, or hands the failure back.
 *
 * @param path The page's own path, to come back to after signing in.
 * @param refreshed Whether this request follows a refresh: a second expiry
 *   then signs in again instead of refreshing in a loop.
 */
export function settle(
  failure: Failure,
  path: string,
  refreshed: boolean,
): ShownFailure {
  const next = encodeURIComponent(safeNext(path));
  switch (failure.kind) {
    case "session-expired":
      redirect(
        refreshed
          ? `/login?ended=1&next=${next}`
          : `/auth/refresh?next=${next}`,
      );
    // eslint-disable-next-line no-fallthrough -- redirect() never returns
    case "sign-in":
      redirect(`/login?ended=1&next=${next}`);
    // eslint-disable-next-line no-fallthrough -- redirect() never returns
    case "not-on-team":
      redirect("/not-on-team");
    // eslint-disable-next-line no-fallthrough -- redirect() never returns
    default:
      return failure;
  }
}
