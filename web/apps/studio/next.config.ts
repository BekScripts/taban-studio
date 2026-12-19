/**
 * Next.js configuration for the team app.
 *
 * - No `X-Powered-By`, no image optimisation route, strict mode.
 * - Workspace packages are TypeScript source, so Next compiles them.
 * - `next dev` would write managed blocks into an `AGENTS.md` in this folder
 *   (agent rules, upgrade nudges, feedback instructions). All three are off;
 *   the repository's own `AGENTS.md` is the only agent guide.
 * - Static files get the same fixed security headers the proxy sets on
 *   everything else, with a policy that allows nothing to run from them.
 */
import type { NextConfig } from "next";

import { FIXED_HEADERS } from "./src/lib/headers";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  experimental: { agentUpgrade: false, agentFeedback: false },
  transpilePackages: ["@solise/services", "@solise/api-client"],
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
