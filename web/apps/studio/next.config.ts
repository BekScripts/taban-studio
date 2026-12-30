/**
 * Next.js configuration for the team app.
 *
 * - No `X-Powered-By`, no image optimisation route, strict mode.
 * - Workspace packages are TypeScript source, so Next compiles them.
 * - `next dev` would write managed blocks into an `AGENTS.md` in this folder
 *   (agent rules, upgrade nudges, feedback instructions). All three are off;
 *   the repository's own `AGENTS.md` is the only agent guide.
 * - The home server's image is built with `TABAN_STANDALONE=1`
 *   (`deploy/studio.Dockerfile`): `next build` then also writes a folder
 *   holding only the files the server needs, traced from all of `web/`. Every
 *   other build and `next start` are unchanged. It is a build switch, not a
 *   setting, so it isn't in `src/settings.ts`.
 * - Static files get the same fixed security headers the proxy sets on
 *   everything else, with a policy that allows nothing to run from them.
 * - The site preview's frame (`src/pages/api/`, the one Pages Router route)
 *   renders with `@taban/sections`, compiled here like the other workspace
 *   packages. Tailwind's compiler stays a plain Node package: it loads a
 *   native addon. The sections find their stylesheet and font files on disk
 *   when they render, and Tailwind resolves `tailwindcss` from beside them,
 *   so the standalone build is told to carry all three. The Pages Router
 *   bundles its dependencies as the App Router does, so `server-only` is
 *   the server's empty module there too, not the one that throws.
 * - Server actions (the forms) take at most 256 KB, and answer no origin but
 *   the app's own: `allowedOrigins` is empty, so Next.js compares an action's
 *   `Origin` with the host the proxy sets from `STUDIO_ORIGIN` (`proxy.ts`,
 *   ADR 0026).
 */
import { join } from "node:path";

import type { NextConfig } from "next";

import { FIXED_HEADERS } from "./src/lib/headers";

// eslint-disable-next-line no-restricted-properties -- a build switch, see above
const standalone = process.env.TABAN_STANDALONE === "1";

const config: NextConfig = {
  ...(standalone && {
    output: "standalone" as const,
    outputFileTracingRoot: join(import.meta.dirname, "../.."),
  }),
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    agentFeedback: false,
    serverActions: { bodySizeLimit: "256kb", allowedOrigins: [] },
  },
  transpilePackages: [
    "@taban/services",
    "@taban/api-client",
    "@taban/sections",
    "@taban/site-types",
  ],
  serverExternalPackages: ["@tailwindcss/node"],
  bundlePagesRouterDependencies: true,
  outputFileTracingIncludes: {
    // A glob over route paths: the frame route is the only one under it.
    "/api/sites/**": [
      "../../packages/sections/src/css/styles.css",
      "../../packages/sections/node_modules/tailwindcss/**/*",
      "../../packages/sections/node_modules/@fontsource*/*/package.json",
      "../../packages/sections/node_modules/@fontsource*/*/files/*-latin-wght-normal.woff2",
      "../../packages/sections/node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2",
    ],
  },
  images: { unoptimized: true },
  headers() {
    return Promise.resolve([
      {
        source: "/_next/static/:path*",
        headers: Object.entries({
          ...FIXED_HEADERS,
          "Content-Security-Policy":
            "default-src 'none'; frame-ancestors 'none'",
        }).map(([key, value]) => ({ key, value })),
      },
    ]);
  },
};

export default config;
