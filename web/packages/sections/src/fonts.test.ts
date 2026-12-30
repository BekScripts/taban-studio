// @vitest-environment jsdom
import { createRequire } from "node:module";
import { statSync } from "node:fs";

import { themes } from "@taban/site-types";
import type { ThemeId } from "@taban/site-types";
import { describe, expect, it } from "vitest";

import { fakeMediaResolver, fakeVideoResolver } from "./fake-media.ts";
import {
  FONT_FILES,
  fontCss,
  fontFilePath,
  renderPage,
  themeFontFiles,
} from "./index.ts";
import type { FontFace, FontFile } from "./index.ts";
import { loadSample } from "./testing.tsx";

const THEME_IDS = Object.keys(themes) as ThemeId[];
const resolveFont = (file: FontFile): string => `/fonts/${file}.woff2`;

/** The page budget for fonts, in bytes: about 120 KB. */
const BUDGET = 120_000;

describe("the font files", () => {
  it.each(FONT_FILES)("%s is a woff2 file on disk", (file) => {
    const path = fontFilePath(file);

    // Variable files, or a one-weight family's single static file.
    expect(path).toMatch(/latin-(wght|400)-normal\.woff2$/);
    expect(statSync(path).size).toBeGreaterThan(10_000);
  });

  it.each(THEME_IDS)("%s loads one or two files, within the budget", (id) => {
    const files = themeFontFiles(id);
    const bytes = files
      .map((file) => statSync(fontFilePath(file)).size)
      .reduce((sum, size) => sum + size, 0);

    expect(files.length).toBeGreaterThanOrEqual(1);
    expect(files.length).toBeLessThanOrEqual(2);
    expect(new Set(files).size).toBe(files.length);
    expect(files[0]).toBe(themes[id].typography.heading_face.file);
    expect(bytes).toBeLessThanOrEqual(BUDGET);
  });

  it("ships no file that no theme uses", () => {
    const used = new Set(THEME_IDS.flatMap((id) => themeFontFiles(id)));

    expect([...used].sort()).toEqual([...FONT_FILES].sort());
  });
});

describe("fontCss", () => {
  it("writes each family once, swapping, with its weight range and a fallback face", () => {
    const css = fontCss(["bold", "clean"], resolveFont);

    // bold: Archivo and Inter; clean: Inter again, written once.
    expect(css.match(/@font-face/g)).toHaveLength(4);
    expect(css).toContain(
      '@font-face{font-family:"Inter";font-style:normal;font-display:swap;font-weight:100 900;src:url(/fonts/inter.woff2) format("woff2")}',
    );
    expect(css).toContain(
      '@font-face{font-family:"Inter Fallback";src:local("Arial");size-adjust:107.12%;ascent-override:90.44%;descent-override:22.52%;line-gap-override:0%}',
    );
    expect(css).toContain('font-family:"Archivo"');
    expect(css).not.toContain("Fraunces");
  });

  it("refuses an address that is not a plain path", () => {
    expect(() => fontCss(["clean"], () => "x) ; } </style>")).toThrow(
      /cannot be written into a stylesheet/,
    );
    expect(() =>
      fontCss(["clean"], () => "https://fonts.example/inter.woff2"),
    ).toThrow(/cannot be written into a stylesheet/);
  });

  it("takes a whole woff2 file as a base64 data: URL", () => {
    const inline = "data:font/woff2;base64,d09GMgABAAA+/w==";
    const css = fontCss(["clean"], () => inline);

    expect(css).toContain(`src:url(${inline}) format("woff2")`);
  });

  it.each([
    "data:text/css;base64,QUJD",
    "data:font/woff2,raw",
    "data:font/woff2;base64,QUJD) ; } </style>",
    "data:font/woff2;base64,QU=JD",
  ])("refuses any other data: URL: %s", (address) => {
    expect(() => fontCss(["clean"], () => address)).toThrow(
      /cannot be written into a stylesheet/,
    );
  });

  it.each(THEME_IDS)("names %s's families in its font stacks", (id) => {
    const { typography } = themes[id];

    for (const [stack, face] of [
      [typography.heading_font, typography.heading_face],
      [typography.body_font, typography.body_face],
    ] as const) {
      expect(stack).toContain(face.family);
      expect(stack).toContain(`"${face.family} Fallback"`);
      expect(stack.indexOf(face.family)).toBe(stack.startsWith('"') ? 1 : 0);
    }
  });
});

describe("the fallback numbers in the catalogue", () => {
  interface Metrics {
    readonly unitsPerEm: number;
    readonly ascent: number;
    readonly descent: number;
    readonly lineGap: number;
    readonly xWidthAvg: number;
  }
  const require = createRequire(import.meta.url);
  const metrics = (name: string): Metrics =>
    require(`@capsizecss/metrics/${name}`) as Metrics;
  const PUBLISHED: Readonly<Record<string, string>> = {
    Inter: "inter",
    Fraunces: "fraunces",
    "Source Sans 3": "sourceSans3",
    Archivo: "archivo",
    Cormorant: "cormorant",
    Jost: "jost",
    "Playfair Display": "playfairDisplay",
    Figtree: "figtree",
    Anton: "anton",
    "Instrument Sans": "instrumentSans",
    Arial: "arial",
    Georgia: "georgia",
  };
  const faces = new Map<string, FontFace>();
  for (const id of THEME_IDS) {
    for (const face of [
      themes[id].typography.heading_face,
      themes[id].typography.body_face,
    ]) {
      faces.set(face.family, face);
    }
  }

  it.each([...faces.values()].map((face) => [face.family, face] as const))(
    "%s match the fonts' published metrics",
    (_family, face) => {
      const font = metrics(PUBLISHED[face.family] ?? "");
      const fallback = metrics(PUBLISHED[face.fallback_font] ?? "");
      // The fallback is scaled so its average letter is as wide as the web
      // font's, then its line box is set to the web font's.
      const scale =
        font.xWidthAvg /
        font.unitsPerEm /
        (fallback.xWidthAvg / fallback.unitsPerEm);
      const share = (units: number): number =>
        (Math.abs(units) / (font.unitsPerEm * scale)) * 100;

      expect(face.size_adjust).toBeCloseTo(scale * 100, 1);
      expect(face.ascent_override).toBeCloseTo(share(font.ascent), 1);
      expect(face.descent_override).toBeCloseTo(share(font.descent), 1);
      expect(face.line_gap_override).toBeCloseTo(share(font.lineGap), 1);
    },
  );
});

describe("a page", () => {
  async function page(id: ThemeId, withFonts: boolean): Promise<Document> {
    const site = loadSample("minimal");
    site.theme = { id };
    const html = await renderPage(site, "", {
      mode: "publish",
      resolveMedia: fakeMediaResolver(site),
      resolveVideo: fakeVideoResolver(site),
      ...(withFonts && { resolveFont }),
    });
    return new DOMParser().parseFromString(html, "text/html");
  }

  it.each(THEME_IDS)(
    "in %s loads and preloads only that theme's fonts, two at most",
    async (id) => {
      const doc = await page(id, true);
      const expected = themeFontFiles(id).map(resolveFont);
      const preloads = [
        ...doc.head.querySelectorAll('link[rel="preload"][as="font"]'),
      ];
      const css =
        doc.head.querySelector("style[data-theme]")?.textContent ?? "";

      expect(preloads.map((link) => link.getAttribute("href"))).toEqual(
        expected,
      );
      expect(preloads.length).toBeLessThanOrEqual(2);
      for (const link of preloads) {
        expect(link.getAttribute("type")).toBe("font/woff2");
        expect(link.hasAttribute("crossorigin")).toBe(true);
      }
      expect(
        [...css.matchAll(/url\(([^)]+)\)/g)].map((match) => match[1]).sort(),
      ).toEqual([...expected].sort());
      expect(css).toContain("font-display:swap");
      // The charset tag still comes first.
      expect(doc.head.firstElementChild?.getAttribute("charset")).toBe("utf-8");
    },
  );

  it("with fonts inlined as data: URLs preloads nothing", async () => {
    const site = loadSample("minimal");
    site.theme = { id: "warm" };
    const html = await renderPage(site, "", {
      mode: "preview",
      resolveMedia: fakeMediaResolver(site),
      resolveVideo: fakeVideoResolver(site),
      resolveFont: () => "data:font/woff2;base64,d09GMg==",
    });
    const doc = new DOMParser().parseFromString(html, "text/html");

    expect(doc.head.querySelector('link[rel="preload"]')).toBeNull();
    expect(doc.head.querySelector("style[data-theme]")?.textContent).toContain(
      "src:url(data:font/woff2;base64,d09GMg==)",
    );
  });

  it("without a font resolver has no font rule and no preload", async () => {
    const doc = await page("warm", false);

    expect(doc.head.querySelector('link[rel="preload"]')).toBeNull();
    expect(
      doc.head.querySelector("style[data-theme]")?.textContent,
    ).not.toContain("@font-face");
  });
});
