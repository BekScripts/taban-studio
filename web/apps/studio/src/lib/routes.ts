/**
 * Which paths a visitor may reach without signing in, and which need only a
 * session rather than team membership. Everything else is protected: the
 * proxy sends a signed-out visitor to sign in, and each page and route
 * handler checks membership itself with `requireMember()`.
 *
 * Tests compare these lists with the built app's routes and its source.
 */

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

/** The session cookie's name. Supabase's client splits it into `.0`, `.1` chunks. */
export const SESSION_COOKIE = "__Host-solise-session";

/** Set for 30 seconds after a refresh, so a second expiry signs in, not loops. */
export const REFRESHED_COOKIE = "__Host-solise-refreshed";

/** How long the session cookie lasts. Supabase's own refresh-token settings end it sooner. */
export const SESSION_DAYS = 7;

/** The request header the proxy uses to tell a page its own path. */
export const PATH_HEADER = "x-solise-path";

/**
 * The request header the proxy uses to hand a page the access token it has
 * just verified, so the page doesn't ask Supabase again. Set only by the
 * proxy, which deletes any copy a caller sent; never sent to the browser.
 */
export const TOKEN_HEADER = "x-solise-access-token";
