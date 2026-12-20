/**
 * The security headers on every response the team app sends.
 *
 * The proxy sets them, with a fresh content security policy nonce per
 * request; `next.config.ts` sets the same fixed headers on static files,
 * which the proxy does not see.
 */

export interface PolicyOptions {
  /**
   * `next dev` needs `'unsafe-eval'` and a websocket for hot reload, and
   * inline styles for its developer tools.
   */
  readonly development: boolean;
  /** Whether the app is served over https. */
  readonly https: boolean;
}

/**
 * The content security policy for one response.
 *
 * Next.js needs only its own scripts and styles: its chunks load from
 * `'self'`, and the nonce covers its inline data scripts, which Next stamps
 * when the proxy puts this policy on the request. Nothing loads from any other
 * host; the browser talks only to the team app.
 */
export function contentSecurityPolicy(
  nonce: string,
  options: PolicyOptions,
): string {
  const script = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  // Next.js's developer tools style themselves inline. A browser ignores
  // 'unsafe-inline' next to a nonce, so in development the nonce goes.
  const style = options.development
    ? ["'self'", "'unsafe-inline'"]
    : ["'self'", `'nonce-${nonce}'`];
  const connect = ["'self'"];
  if (options.development) {
    script.push("'unsafe-eval'");
    connect.push("ws:");
  }
  const directives = [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    `style-src ${style.join(" ")}`,
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ];
  if (options.https) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** The headers every response carries, apart from the content security policy. */
export const FIXED_HEADERS: Readonly<Record<string, string>> = {
  // Not "no-referrer": with it, browsers send `Origin: null` on the app's own
  // form posts, and the proxy's origin check refuses every sign-in.
  // "same-origin" keeps the Origin there and sends nothing to other sites.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

/** Sets the security headers on a response the proxy sends or passes on. */
export function applySecurityHeaders(
  headers: Headers,
  nonce: string,
  options: PolicyOptions,
): void {
  headers.set("Content-Security-Policy", contentSecurityPolicy(nonce, options));
  for (const [name, value] of Object.entries(FIXED_HEADERS))
    headers.set(name, value);
  headers.set("Cache-Control", "no-store");
}

/** The nonce the proxy put in the request's content security policy, or a fresh one. */
export function nonceFrom(headers: Headers): string {
  const policy = headers.get("Content-Security-Policy") ?? "";
  return /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy)?.[1] ?? makeNonce();
}

/** A fresh nonce: 16 random bytes, base64. */
export function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
