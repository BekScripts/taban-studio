import { defineConfig } from "vitest/config";

/**
 * The sections package's checks in a real browser: only `browser/`'s
 * `*.browser.test.ts` files, which drive headless Chrome. The workspace's
 * own Vitest run (`make check`) never includes them, so the gate needs no
 * Chrome; `make check-reflow` runs them, as it already needs Chrome.
 */
export default defineConfig({
  test: {
    include: ["browser/**/*.browser.test.ts"],
    environment: "node",
    fileParallelism: false,
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
