import { createHash } from "node:crypto";

import { HERO_VIDEO_SCRIPT } from "@taban/sections";
import { describe, expect, it } from "vitest";

import {
  applyPreviewHeaders,
  applySecurityHeaders,
  contentSecurityPolicy,
  HERO_VIDEO_SCRIPT_HASH,
  makeNonce,
  nonceFrom,
  PREVIEW_SANDBOX,
  previewPolicy,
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
        "frame-src 'self'",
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

describe("the preview frame's headers", () => {
  it("hash the hero video script, the only script a site page carries", () => {
    const digest = createHash("sha256")
      .update(HERO_VIDEO_SCRIPT, "utf8")
      .digest("base64");

    expect(HERO_VIDEO_SCRIPT_HASH).toBe(`sha256-${digest}`);
  });

  it("allow nothing to be fetched, and only that script to run", () => {
    expect(previewPolicy()).toBe(
      [
        "default-src 'none'",
        `script-src '${HERO_VIDEO_SCRIPT_HASH}'`,
        "style-src 'unsafe-inline'",
        "img-src data:",
        "font-src data:",
        "media-src data:",
        "form-action 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "frame-ancestors 'self'",
        "sandbox allow-scripts allow-top-navigation-by-user-activation",
      ].join("; "),
    );
  });

  it("never let the frame share the app's origin, open windows or post", () => {
    const flags = PREVIEW_SANDBOX.split(" ");

    expect(flags.sort()).toEqual([
      "allow-scripts",
      "allow-top-navigation-by-user-activation",
    ]);
  });

  it("are set with the fixed headers and no-store", () => {
    const headers = new Headers();

    applyPreviewHeaders(headers);

    expect(Object.fromEntries(headers)).toEqual({
      "content-security-policy": previewPolicy(),
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
      "cross-origin-opener-policy": "same-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
      "cache-control": "no-store",
    });
  });
});
