/**
 * Where to go after signing in. The only way a value from a URL may become a
 * place the app sends someone, or a URL it renders.
 */

const LONGEST = 2048;

/**
 * Returns `raw` if it is a path inside the app, or `/` otherwise.
 *
 * Accepted: a path starting with a single `/`, with an optional query, made
 * of printable ASCII. Refused, and answered `/`: anything absolute or
 * scheme-relative (`https://…`, `//host`), any backslash (browsers read `/\`
 * as `//`), control characters and spaces, encoded slashes or backslashes
 * that could become one after decoding, fragments, anything longer than 2 KiB,
 * and the sign-in pages themselves, which would loop.
 */
export function safeNext(raw: string | null | undefined): string {
  if (raw === null || raw === undefined || raw === "" || raw.length > LONGEST) {
    return "/";
  }
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (!/^[\x21-\x7e]+$/.test(raw)) return "/";
  if (raw.includes("\\") || raw.includes("#")) return "/";
  if (/%(2f|5c|00)/i.test(raw)) return "/";
  let url: URL;
  try {
    url = new URL(raw, "https://studio.invalid");
  } catch {
    return "/";
  }
  if (url.origin !== "https://studio.invalid") return "/";
  if (url.pathname === "/login" || url.pathname.startsWith("/auth/"))
    return "/";
  return url.pathname + url.search;
}
