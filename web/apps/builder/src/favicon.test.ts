// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { themes } from "@solise/site-types";
import type { SiteFile, ThemeId } from "@solise/site-types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildSite } from "./build.ts";
import { faviconLetter, faviconSvg } from "./favicon.ts";

// These tests build whole sites: Python validation, image encoding and
// dozens of pages. On a loaded or two-core machine one build can pass
// Vitest's default five seconds, so they get room.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const MINIMAL = join(root, "contracts/examples/valid/minimal.json");

function minimal(change: (site: SiteFile) => void = () => undefined): SiteFile {
  const site = JSON.parse(readFileSync(MINIMAL, "utf8")) as SiteFile;
  change(site);
  return site;
}

function parseSvg(svg: string): Document {
  return new DOMParser().parseFromString(svg, "image/svg+xml");
}

describe("faviconLetter", () => {
  it.each([
    ["Copperlark Plumbing", "C"],
    ["fern & fade studio", "F"],
    ["& Sons Roofing", "S"],
    ["24 Hour Locksmith", "2"],
    ["Élan Hair", "É"],
    ["***", ""],
  ])("of %s is %s", (name, letter) => {
    expect(faviconLetter(name)).toBe(letter);
  });
});

describe("faviconSvg", () => {
  it.each(Object.keys(themes) as ThemeId[])(
    "is a rounded square in the %s theme's primary colour, lettered in on-primary",
    (id) => {
      const site = minimal((file) => {
        file.theme = { id };
      });
      const svg = parseSvg(faviconSvg(site));
      const square = svg.querySelector("rect");
      const letter = svg.querySelector("text");

      expect(svg.querySelector("parsererror")).toBeNull();
      expect(square?.getAttribute("fill")).toBe(themes[id].colours.primary);
      expect(Number(square?.getAttribute("rx"))).toBeGreaterThan(0);
      expect(letter?.getAttribute("fill")).toBe(themes[id].colours.on_primary);
      expect(letter?.textContent).toBe("F");
    },
  );

  it("follows a primary colour override, and picks the on-primary to match", () => {
    const dark = parseSvg(
      faviconSvg(
        minimal((file) => {
          file.theme = { id: "clean", primary_colour: "#1F6B3A" };
        }),
      ),
    );
    const light = parseSvg(
      faviconSvg(
        minimal((file) => {
          file.theme = { id: "bold", primary_colour: "#ffe08a" };
        }),
      ),
    );

    expect(dark.querySelector("rect")?.getAttribute("fill")).toBe("#1f6b3a");
    expect(dark.querySelector("text")?.getAttribute("fill")).toBe("#ffffff");
    expect(light.querySelector("rect")?.getAttribute("fill")).toBe("#ffe08a");
    expect(light.querySelector("text")?.getAttribute("fill")).not.toBe(
      "#ffffff",
    );
  });

  it("ignores an accent override", () => {
    const plain = faviconSvg(minimal());
    const accented = faviconSvg(
      minimal((file) => {
        file.theme = { ...file.theme, accent_colour: "#ff00aa" };
      }),
    );

    expect(accented).toBe(plain);
  });

  it("escapes the letter and is the same text every time", () => {
    const site = minimal((file) => {
      file.business.name = "<Angle> Bracket Builders";
    });

    // "<" is not a letter, so the first letter is the A after it.
    expect(parseSvg(faviconSvg(site)).querySelector("text")?.textContent).toBe(
      "A",
    );
    expect(faviconSvg(site)).toBe(faviconSvg(site));
    expect(faviconSvg(site)).not.toMatch(/<script|href=|url\(/);
  });
});

describe("a built site", () => {
  let work: string;
  let out: string;

  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), "solise-favicon-"));
    const result = await buildSite({
      sitePath: MINIMAL,
      mediaDir: work,
      outDir: join(work, "out"),
      baseUrl: "https://fictional-falls.example",
      year: 2026,
      validate: () =>
        Promise.resolve(
          minimal((file) => {
            file.theme = { id: "warm", primary_colour: "#7a3e12" };
          }),
        ),
    });
    out = result.outDir;
  });

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it("holds favicon.svg, in the site's overridden primary colour", async () => {
    const svg = await readFile(join(out, "favicon.svg"), "utf8");

    expect(parseSvg(svg).querySelector("rect")?.getAttribute("fill")).toBe(
      "#7a3e12",
    );
  });

  it("links the icon from every page's head", async () => {
    const html = await readFile(join(out, "index.html"), "utf8");
    const links = new DOMParser()
      .parseFromString(html, "text/html")
      .head.querySelectorAll('link[rel="icon"]');

    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("type")).toBe("image/svg+xml");
    expect(links[0]?.getAttribute("href")).toBe("/favicon.svg");
  });
});
