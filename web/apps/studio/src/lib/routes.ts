/**
 * Which paths a visitor may reach without signing in, and which need only a
 * session rather than team membership. Everything else is protected: the
 * proxy sends a signed-out visitor to sign in, and each page and route
 * handler checks membership itself with `requireMember()`.
 *
 * Tests compare these lists with the built app's routes and its source.
 */
import { isUuid } from "./ids.ts";

/** Reachable signed out. Nothing here shows or returns anyone's data. */
export const PUBLIC_PATHS: ReadonlySet<string> = new Set([
  "/login",
  "/auth/sign-in",
  "/auth/sign-out",
  "/robots.txt",
  "/icon.svg",
]);

/** Need a session, but not membership: they serve someone the API refused. */
export const SESSION_PATHS: ReadonlySet<string> = new Set([
  "/not-on-team",
  "/auth/refresh",
]);

/**
 * The site preview's frame: one page of one version of a site, rendered from
 * its site file. The only route in the Pages Router (`src/pages/api/`),
 * because an App Router route handler can't render the section library. It
 * answers with a policy of its own (`previewPolicy` in `headers.ts`).
 */
const PREVIEW_FRAME = /^\/api\/sites\/[^/]+\/frame\/[^/]+$/;

/** Whether a path is the preview frame's, which gets the frame's headers. */
export function isPreviewFrame(path: string): boolean {
  return PREVIEW_FRAME.test(path);
}

/** The address of the preview frame for one page of one version of a site. */
export function previewFrameHref(
  siteId: string,
  versionId: string,
  page: string,
  width: number,
): string {
  const query = new URLSearchParams({ page, width: String(width) });
  return `/api/sites/${encodeURIComponent(siteId)}/frame/${encodeURIComponent(versionId)}?${query.toString()}`;
}

/**
 * The address of a site's page in the team app, showing one page at one
 * width, and with `part` the content editor open on that part.
 */
export function sitePreviewHref(
  siteId: string,
  page: string,
  width: number,
  part?: string,
): string {
  const query = new URLSearchParams({
    ...(part === undefined ? {} : { part }),
    page,
    width: String(width),
  });
  return `/sites/${encodeURIComponent(siteId)}?${query.toString()}`;
}

const SITE_PAGE = /^\/sites\/([^/?#]+)(?:[?#]|$)/;

/** The site a path is the page of, if it is one. */
export function siteIdOf(path: string): string | undefined {
  const id = SITE_PAGE.exec(path)?.[1];
  return id !== undefined && isUuid(id) ? id : undefined;
}

/** The session cookie's name. Supabase's client splits it into `.0`, `.1` chunks. */
export const SESSION_COOKIE = "__Host-taban-session";

/** Set for 30 seconds after a refresh, so a second expiry signs in, not loops. */
export const REFRESHED_COOKIE = "__Host-taban-refreshed";

/** How long the session cookie lasts. Supabase's own refresh-token settings end it sooner. */
export const SESSION_DAYS = 7;

/** The request header the proxy uses to tell a page its own path. */
export const PATH_HEADER = "x-taban-path";

/**
 * The request header the proxy uses to hand a page the access token it has
 * just verified, so the page doesn't ask Supabase again. Set only by the
 * proxy, which deletes any copy a caller sent; never sent to the browser.
 */
export const TOKEN_HEADER = "x-taban-access-token";
