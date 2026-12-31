// @vitest-environment jsdom
/**
 * Fonts in built sites: each theme's site holds and loads only that theme's
 * files, from its own folder, and nothing on any page comes from another
 * host.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { fontFilePath, themeFontFiles } from "@taban/sections";
import { scriptProblems } from "@taban/sections/script-check";
import type { SiteFile, ThemeId } from "@taban/site-types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildSite } from "./build.ts";
import { buildCatalog } from "./catalog.ts";
import { prepareFonts } from "./fonts.ts";

// These tests build whole sites: Python validation, image encoding and
// dozens of pages. On a loaded or two-core machine one build can pass
// Vitest's default five seconds, so they get room.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FIXTURES = join(root, "fixtures/sites");
const SITES: readonly (readonly [string, ThemeId])[] = [
  ["clovermint-lawn-co", "clean"],
  ["fern-and-fade-studio", "warm"],
  ["copperlark-plumbing", "bold"],
];

/** The page budget for fonts, in bytes: about 120 KB. */
const BUDGET = 120_000;

let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-fonts-"));
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

/**
 * Every address a page makes the browser fetch by itself: stylesheets,
 * preloads, icons, images, video, and `url()` in its CSS. Links a visitor
 * follows and frames of other sites are not fetched as part of the page,
 * and nor is the canonical link, which only names the page.
 */
function fetched(doc: Document): string[] {
  const addresses: string[] = [];
  for (const element of doc.querySelectorAll(
    'link[href]:not([rel="canonical"]), img[src], video[src], video[poster], source[src], script[src]',
  )) {
    for (const name of ["href", "src", "poster"]) {
      const value = element.getAttribute(name);
      if (value !== null) addresses.push(value);
    }
  }
  for (const element of doc.querySelectorAll("[srcset], [imagesrcset]")) {
    const set =
      element.getAttribute("srcset") ?? element.getAttribute("imagesrcset");
    for (const source of (set ?? "").split(", ")) {
      addresses.push(source.split(" ")[0] ?? "");
    }
  }
  for (const style of doc.querySelectorAll("style")) {
    for (const match of style.textContent.matchAll(/url\(([^)]+)\)/g)) {
      addresses.push(match[1] ?? "");
    }
    expect(style.textContent).not.toMatch(/@import/);
  }
  return addresses;
}

describe("prepareFonts", () => {
  it("copies each file byte for byte under a hashed name", async () => {
    const { files, resolveFont } = await prepareFonts(["inter", "archivo"]);

    expect(files.map((file) => file.path)).toEqual([
      expect.stringMatching(/^fonts\/inter-[0-9a-f]{8}\.woff2$/),
      expect.stringMatching(/^fonts\/archivo-[0-9a-f]{8}\.woff2$/),
    ]);
    expect(resolveFont("inter")).toBe(`/${files[0]?.path ?? ""}`);
    expect(
      Buffer.from(files[0]?.bytes ?? []).equals(
        readFileSync(fontFilePath("inter")),
      ),
    ).toBe(true);
    expect(() => resolveFont("fraunces")).toThrow(/was not prepared/);
  });
});

describe.each(SITES)("the %s site, in the %s theme", (slug, theme) => {
  let out: string;
  let files: readonly string[];
  const pages: Document[] = [];

  beforeAll(async () => {
    const result = await buildSite({
      sitePath: join(FIXTURES, slug, "site.json"),
      mediaDir: join(FIXTURES, slug, "media"),
      outDir: join(work, slug),
      baseUrl: `https://${slug}.example`,
      year: 2026,
      validate: (path) =>
        readFile(path, "utf8").then((text) => JSON.parse(text) as SiteFile),
    });
    out = result.outDir;
    files = result.files;
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      pages.push(parse(await readFile(join(out, file), "utf8")));
    }
  });

  it("holds exactly its theme's font files, within the budget", async () => {
    const fonts = files.filter((file) => file.startsWith("fonts/"));
    let bytes = 0;
    for (const file of fonts) bytes += (await readFile(join(out, file))).length;

    expect(
      fonts.map((file) => file.replace(/-[0-9a-f]{8}\.woff2$/, "")).sort(),
    ).toEqual(
      themeFontFiles(theme)
        .map((file) => `fonts/${file}`)
        .sort(),
    );
    expect(bytes).toBeLessThanOrEqual(BUDGET);
  });

  it("loads only those files on every page, preloading two at most", () => {
    const fonts = files
      .filter((file) => file.startsWith("fonts/"))
      .map((file) => `/${file}`)
      .sort();
    expect(pages.length).toBeGreaterThan(1);
    for (const doc of pages) {
      const preloads = [
        ...doc.head.querySelectorAll('link[rel="preload"][as="font"]'),
      ].map((link) => link.getAttribute("href") ?? "");
      const css =
        doc.head.querySelector("style[data-theme]")?.textContent ?? "";
      const inCss = [...css.matchAll(/url\(([^)]+)\)/g)].map(
        (match) => match[1] ?? "",
      );

      expect([...preloads].sort()).toEqual(fonts);
      expect(preloads.length).toBeLessThanOrEqual(2);
      expect([...inCss].sort()).toEqual(fonts);
      expect(css).toContain("font-display:swap");
      expect(css).toContain("size-adjust:");
    }
  });

  it("fetches nothing from another host", () => {
    let checked = 0;
    for (const doc of pages) {
      for (const address of fetched(doc)) {
        expect(address, address).toMatch(/^\/(?!\/)/);
        expect(files, address).toContain(address.slice(1));
        checked += 1;
      }
      expect(
        scriptProblems(doc, { heroVideo: false, structuredData: true }),
      ).toEqual([]);
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe("the catalog", () => {
  it("holds every font file, preloads none, and fetches nothing from another host", async () => {
    const { outDir, files } = await buildCatalog({
      fixturesDir: FIXTURES,
      outDir: join(work, "catalog"),
      year: 2026,
      validate: (path) =>
        readFile(path, "utf8").then((text) => JSON.parse(text) as SiteFile),
    });

    expect(
      files
        .filter((file) => file.startsWith("fonts/"))
        .map((file) => file.replace(/-[0-9a-f]{8}\.woff2$/, "")),
    ).toEqual([
      "fonts/anton",
      "fonts/archivo",
      "fonts/cormorant",
      "fonts/figtree",
      "fonts/fraunces",
      "fonts/instrument-sans",
      "fonts/inter",
      "fonts/jost",
      "fonts/playfair-display",
      "fonts/source-sans-3",
    ]);
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      const doc = parse(await readFile(join(outDir, file), "utf8"));

      expect(
        doc.head.querySelector('link[rel="preload"][as="font"]'),
        file,
      ).toBeNull();
      expect(
        doc.head.querySelector("style[data-theme]")?.textContent,
        file,
      ).toContain("@font-face");
      for (const address of fetched(doc)) {
        expect(address, `${file}: ${address}`).toMatch(/^\/(?!\/)/);
        expect(files, `${file}: ${address}`).toContain(address.slice(1));
      }
    }
  });
});
