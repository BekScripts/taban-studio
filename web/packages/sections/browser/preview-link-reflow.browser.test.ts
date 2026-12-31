/**
 * The preview banner in a real browser, which jsdom cannot give: with the
 * option on, every fixture page in every theme, at 320 and 375px, must not
 * scroll sideways, and the banner must sit in normal flow at the top, above
 * the header, inside the screen, on one line or wrapping cleanly. Run by
 * `make check-reflow` (`vitest.browser.config.ts`), never by `make check`.
 *
 * Pages are written to a temporary folder and opened over `file:`, with
 * stand-in media as `data:` images and the device's fonts, so nothing is
 * served and any request to another host fails the test.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  CHROME_CANDIDATES,
  Tab,
  closeChrome,
  findChrome,
  launchChrome,
} from "@taban/headless-chrome";
import type { ChromeProcess } from "@taban/headless-chrome";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { renderPage, standInMedia } from "../src/index.ts";
import {
  THEME_IDS,
  fixtureSlugs,
  inTheme,
  loadFixture,
} from "../src/testing.tsx";

/** The phone widths the banner must fit. */
const WIDTHS = [320, 375] as const;

const PAGES = fixtureSlugs().flatMap((fixture) =>
  THEME_IDS.flatMap((id) => {
    const site = inTheme(loadFixture(fixture), id);
    return site.pages.map(
      (page) =>
        [
          `${fixture} /${page.slug || "home"} in ${id}`,
          site,
          page.slug,
        ] as const,
    );
  }),
);

/** What the page shows at one width, measured in the browser. */
interface Measure {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly banners: number;
  readonly position: string;
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly headerTop: number;
  readonly overflows: boolean;
  readonly lines: number;
}

const MEASURE = `document.fonts.ready.then(() => {
  const banner = document.querySelector("[data-preview-banner]");
  const text = banner.querySelector("p");
  const header = document.querySelector("body > header");
  const box = banner.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(text);
  return JSON.stringify({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    banners: document.querySelectorAll("[data-preview-banner]").length,
    position: getComputedStyle(banner).position,
    top: box.top + window.scrollY,
    left: box.left,
    right: box.right,
    bottom: box.bottom,
    headerTop: header.getBoundingClientRect().top,
    overflows: banner.scrollWidth > banner.clientWidth || text.scrollWidth > text.clientWidth,
    lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size,
  });
})`;

/** A port nothing on this computer is listening on, for DevTools. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

let chrome: ChromeProcess | undefined;
let tab: Tab | undefined;
let folder = "";

beforeAll(async () => {
  const path = findChrome();
  if (path === undefined) {
    throw new Error(
      `The preview banner's browser check needs Chrome or Chromium, and found none at: ${CHROME_CANDIDATES.join(", ")}.`,
    );
  }
  folder = await mkdtemp(join(tmpdir(), "taban-preview-link-"));
  const port = await freePort();
  chrome = await launchChrome(path, port, {
    profilePrefix: "taban-preview-link-chrome-",
  });
  tab = await Tab.open(port);
});

afterAll(async () => {
  tab?.close();
  if (chrome !== undefined) await closeChrome(chrome);
  if (folder !== "") await rm(folder, { recursive: true, force: true });
});

describe("a preview link's banner in Chrome", () => {
  it.each(PAGES.map((page, index) => [...page, index] as const))(
    "%s: no sideways scroll, and the banner fits above the header at 320 and 375px",
    async (_name, site, slug, index) => {
      if (tab === undefined) throw new Error("Chrome did not start.");
      const html = await renderPage(site, slug, {
        mode: "preview",
        ...standInMedia(site),
        year: 2026,
        previewLink: true,
      });
      const file = join(folder, `${String(index)}.html`);
      await writeFile(file, html);
      tab.takeRequests();

      for (const width of WIDTHS) {
        await tab.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 800,
          deviceScaleFactor: 1,
          mobile: true,
        });
        if (width === WIDTHS[0]) await tab.navigate(pathToFileURL(file).href);
        const page = JSON.parse(String(await tab.evaluate(MEASURE))) as Measure;

        expect(page.scrollWidth, `scroll width at ${String(width)}px`).toBe(
          page.clientWidth,
        );
        expect(page.clientWidth).toBe(width);
        expect(page.banners).toBe(1);
        expect(page.position).toBe("static");
        expect(page.top).toBe(0);
        expect(page.left).toBeGreaterThanOrEqual(0);
        expect(page.right).toBeLessThanOrEqual(width);
        expect(page.bottom).toBeLessThanOrEqual(page.headerTop);
        expect(page.overflows).toBe(false);
        expect(page.lines).toBeGreaterThanOrEqual(1);
        expect(page.lines).toBeLessThanOrEqual(2);
      }

      const elsewhere = tab
        .takeRequests()
        .filter((url) => !url.startsWith("file:") && !url.startsWith("data:"));
      expect(elsewhere).toEqual([]);
    },
  );
});
