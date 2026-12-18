/**
 * Where to go after signing in. The only way a value from a URL may become a
 * place the app sends someone, or a URL it renders.
 */

const LONGEST = 2048;
const BASE = "https://studio.invalid";

/**
 * Returns `raw` if it is a path inside the app, or `/` otherwise.
 *
 * Accepted: a path starting with a single `/`, with an optional query, made
 * of printable ASCII. Refused, and answered `/`:
 *
 * - anything absolute or scheme-relative (`https://…`, `//host`);
 * - any `//` anywhere in the path, and any dot segment (`.` or `..`, literal
 *   or `%2e`-encoded): normalising `/.//host` or `/x/..//host` would
 *   otherwise produce `//host`, another site;
 * - any backslash (browsers read `/\` as `//`), control characters and
 *   spaces, encoded slashes, backslashes or nulls, and fragments;
 * - anything longer than 2 KiB, and the sign-in pages themselves, which
 *   would loop.
 *
 * What comes back is checked once more after normalising: it must start with
 * a single `/` and resolve to the origin it was parsed on.
 */
export function safeNext(raw: string | null | undefined): string {
  if (raw === null || raw === undefined || raw === "" || raw.length > LONGEST) {
    return "/";
  }
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (!/^[\x21-\x7e]+$/.test(raw)) return "/";
  if (raw.includes("\\") || raw.includes("#")) return "/";
  if (/%(2f|5c|00)/i.test(raw)) return "/";
  const path = raw.split("?", 1)[0] ?? "";
  if (path.includes("//")) return "/";
  if (/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(path)) return "/";

  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return "/";
  }
  if (url.origin !== BASE) return "/";
  if (url.pathname === "/login" || url.pathname.startsWith("/auth/")) {
    return "/";
  }
  const safe = url.pathname + url.search;
  if (!safe.startsWith("/") || safe.startsWith("//")) return "/";
  if (new URL(safe, BASE).origin !== BASE) return "/";
  return safe;
}
