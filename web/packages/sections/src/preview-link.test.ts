import type { SiteFile } from "@taban/site-types";
import { describe, expect, it } from "vitest";

import { buildCss, classNamesIn } from "./css/build.ts";
import { renderPage, standInMedia } from "./index.ts";
import type { PreviewFrame, RenderContext, RenderMode } from "./index.ts";
import {
  THEME_IDS,
  fixtureSlugs,
  inTheme,
  loadFixture,
  loadSample,
  render,
} from "./testing.tsx";
import { withLayoutsShifted, withOtherLayouts } from "./layouts.ts";

/** The two things a preview link adds to a page, exactly as written. */
const BANNER =
  '<aside aria-label="Preview notice" data-preview-banner="" class="bg-primary text-on-primary">' +
  '<p class="mx-auto max-w-content px-4 py-2 text-center text-small">Preview by Taban Digital</p>' +
  "</aside>";
const ROBOTS = '<meta name="robots" content="noindex, nofollow"/>';

/** The page's CSS, which `renderPage` builds for exactly the classes it uses. */
const CSS = /<style data-css="">[\s\S]*?<\/style>/;

const REFUSED =
  "previewLink is for preview renders only: a published page never carries the preview banner or the noindex tag.";

/** The team app's preview addresses, as `frame.test.ts` builds them. */
const frame: PreviewFrame = {
  pageHref: (slug) => `/sites/s1?page=${encodeURIComponent(slug)}&width=375`,
};

type Page = readonly [name: string, site: SiteFile, slug: string];

function pagesInEveryTheme(
  label: string,
  sample: SiteFile,
  modes: readonly RenderMode[],
): (readonly [...Page, RenderMode])[] {
  return THEME_IDS.flatMap((id) => {
    const site = inTheme(sample, id);
    return site.pages.flatMap((page) =>
      modes.map(
        (mode) =>
          [
            `${label} /${page.slug || "home"} in ${id}, ${mode}`,
            site,
            page.slug,
            mode,
          ] as const,
      ),
    );
  });
}

const FIXTURE_PAGES = fixtureSlugs().flatMap((slug) =>
  pagesInEveryTheme(`fixture ${slug}`, loadFixture(slug), [
    "preview",
    "publish",
  ]),
);

const full = loadSample("full");
const SAMPLE_PAGES = [
  ...pagesInEveryTheme("minimal", loadSample("minimal"), [
    "preview",
    "publish",
  ]),
  ...pagesInEveryTheme("full", full, ["preview"]),
  ...pagesInEveryTheme("full (other layouts)", withOtherLayouts(full), [
    "preview",
  ]),
  ...pagesInEveryTheme("full (third layouts)", withLayoutsShifted(full, 2), [
    "preview",
  ]),
];

const FRAME_PAGES: Page[] = [
  ...fixtureSlugs().map((slug) => [slug, loadFixture(slug)] as const),
  ["the full sample", full] as const,
].flatMap(([name, site]) =>
  site.pages.map((page) => [`${name} /${page.slug}`, site, page.slug] as const),
);

function count(html: string, fragment: string): number {
  return html.split(fragment).length - 1;
}

describe("asking for a preview link in publish mode", () => {
  it.each([
    ["a fixture", loadFixture(fixtureSlugs()[0] ?? "")],
    ["the minimal sample", loadSample("minimal")],
  ])("is refused for %s", async (_name, site) => {
    await expect(render(site, "", "publish", false, true)).rejects.toThrow(
      REFUSED,
    );
  });

  it("is refused before the page is even looked up", async () => {
    await expect(
      render(loadSample("minimal"), "nowhere", "publish", false, true),
    ).rejects.toThrow(REFUSED);
  });
});

describe("without a preview link, a page is what it was", () => {
  it.each([...FIXTURE_PAGES, ...SAMPLE_PAGES])(
    "%s: left out, false and undefined give the same bytes, with no banner or robots meta",
    async (_name, site, slug, mode) => {
      const context = {
        mode,
        ...standInMedia(site),
        year: 2026,
      };

      const left = await renderPage(site, slug, context);
      const off = await renderPage(site, slug, {
        ...context,
        previewLink: false,
      });
      // TypeScript refuses an explicit undefined here, but a caller outside
      // its checks could still pass one.
      const unset = await renderPage(site, slug, {
        ...context,
        previewLink: undefined,
      } as unknown as RenderContext);

      expect(off).toBe(left);
      expect(unset).toBe(left);
      expect(left).not.toContain("data-preview-banner");
      expect(left).not.toContain('name="robots"');
    },
  );

  it.each(FRAME_PAGES)(
    "%s in the preview frame: unchanged, with no banner or robots meta",
    async (_name, site, slug) => {
      const context = {
        mode: "preview",
        ...standInMedia(site),
        frame,
      } as const;

      const left = await renderPage(site, slug, context);
      const off = await renderPage(site, slug, {
        ...context,
        previewLink: false,
      });

      expect(off).toBe(left);
      expect(left).not.toContain("data-preview-banner");
      expect(left).not.toContain('name="robots"');
    },
  );
});

describe("a preview link adds the banner and the robots meta, and nothing else", () => {
  it.each(FIXTURE_PAGES.filter(([, , , mode]) => mode === "preview"))(
    "%s: the same bytes but those two, and the CSS for the banner's classes",
    async (_name, site, slug) => {
      const off = await render(site, slug, "preview");
      const on = await render(site, slug, "preview", false, true);
      const offCss = CSS.exec(off)?.[0] ?? "";
      const onCss = CSS.exec(on)?.[0] ?? "";

      expect(offCss).not.toBe("");
      expect(count(on, BANNER)).toBe(1);
      expect(count(on, ROBOTS)).toBe(1);
      // In every theme: the banner opens the body, the skip link right after
      // it, and the robots meta follows the description, in the head.
      // `render.test.ts` and `a11y.test.ts` check the same pages in the DOM
      // and with axe-core, in each fixture's own theme.
      expect(on).toContain(`<body>${BANNER}<a href="#main"`);
      expect(on).toMatch(
        /<meta name="description" content="[^"]*"\/><meta name="robots" content="noindex, nofollow"\/><meta property="og:title"/,
      );
      expect(on.indexOf(ROBOTS)).toBeLessThan(on.indexOf("</head>"));
      expect(
        on
          .replace(BANNER, "")
          .replace(ROBOTS, "")
          .replace(onCss, () => offCss),
      ).toBe(off);
      // The page's CSS is built for the classes it uses, so it gains the
      // rules for any of the banner's classes the page had not used.
      const classes = [...classNamesIn(off), ...classNamesIn(BANNER)];
      expect(onCss).toBe(
        `<style data-css="">${await buildCss(classes)}</style>`,
      );
    },
  );
});
