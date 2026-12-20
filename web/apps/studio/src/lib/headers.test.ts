import { describe, expect, it } from "vitest";

import {
  applySecurityHeaders,
  contentSecurityPolicy,
  makeNonce,
  nonceFrom,
} from "./headers";

const PRODUCTION = { development: false, https: true };

describe("contentSecurityPolicy", () => {
  it("allows only the app itself, and scripts carrying the nonce", () => {
    expect(contentSecurityPolicy("abc", PRODUCTION)).toBe(
      [
        "default-src 'self'",
        "script-src 'self' 'nonce-abc' 'strict-dynamic'",
        "style-src 'self' 'nonce-abc'",
        "img-src 'self'",
        "font-src 'self'",
        "connect-src 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "upgrade-insecure-requests",
      ].join("; "),
    );
  });

  it("never allows inline code or eval outside next dev", () => {
    const policy = contentSecurityPolicy("abc", {
      development: false,
      https: false,
    });

    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|upgrade-insecure/);
  });

  it("allows next dev's eval and websocket in development only", () => {
    const policy = contentSecurityPolicy("abc", {
      development: true,
      https: false,
    });

    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toContain("connect-src 'self' ws:");
  });

  it("allows next dev's inline styles in development only, without a nonce that would cancel them", () => {
    const policy = contentSecurityPolicy("abc", {
      development: true,
      https: false,
    });

    expect(policy).toContain("style-src 'self' 'unsafe-inline';");
    expect(policy).toContain("script-src 'self' 'nonce-abc'");
  });
});

describe("the other headers", () => {
  it("are set with the policy and no-store", () => {
    const headers = new Headers();

    applySecurityHeaders(headers, "abc", PRODUCTION);

    expect(Object.fromEntries(headers)).toMatchObject({
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
      "cache-control": "no-store",
    });
  });
});

describe("nonces", () => {
  it("are fresh each time", () => {
    expect(new Set(Array.from({ length: 50 }, makeNonce)).size).toBe(50);
  });

  it("are read back from the policy the proxy put on the request", () => {
    const headers = new Headers();
    applySecurityHeaders(headers, "bm9uY2U=", PRODUCTION);

    expect(nonceFrom(headers)).toBe("bm9uY2U=");
  });
});
