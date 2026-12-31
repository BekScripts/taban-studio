// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";

import { buildCss } from "./css/build.ts";
import { backgroundVideo } from "./media.ts";
import { themeCss, UnpublishablePlaceholderError } from "./index.ts";
import {
  hiddenTextEscapingScroll,
  undefinedProperties,
  loadSample,
  render,
  renderCase,
  renderCases,
  scriptProblems,
  socialTags,
} from "./testing.tsx";

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/i;

/** Everything a keyboard can reach, in document order. */
const FOCUSABLE =
  "a[href], button, input, select, textarea, summary, iframe, video[controls], [tabindex]:not([tabindex='-1'])";

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

function headings(doc: Document): string[] {
  return [...doc.querySelectorAll("h1, h2, h3, h4, h5, h6")].map(
    (heading) => heading.tagName,
  );
}

const cases = renderCases();
const rendered = new Map<string, string>();
const documents = new Map<string, Document>();

beforeAll(async () => {
  for (const testCase of cases) {
    rendered.set(testCase.name, await renderCase(testCase));
  }
});

// jsdom never frees a parsed page whose elements have ids: they stay in the
// window's named-property tracker. Parsing a page for every test held about
// 2.7 GB, over the CI runner's 2 GB heap, so each page is parsed once and its
// tests share the document. A test must not change it.
function page(name: string): Document {
  let doc = documents.get(name);
  if (doc === undefined) {
    doc = parse(rendered.get(name) ?? "");
    documents.set(name, doc);
  }
  return doc;
}

describe.each(cases.map((testCase) => [testCase.name, testCase] as const))(
  "%s",
  (name, testCase) => {
    it("has exactly one h1, and heading levels never skip", () => {
      const levels = headings(page(name)).map((tag) => Number(tag.slice(1)));

      expect(levels.filter((level) => level === 1)).toHaveLength(1);
      expect(levels[0]).toBe(1);
      for (const [index, level] of levels.entries()) {
        expect(level).toBeLessThanOrEqual((levels[index - 1] ?? 0) + 1);
      }
    });

    it("has the landmarks, and a skip link to the main content first", () => {
      const doc = page(name);

      for (const landmark of ["header", "nav", "main", "footer"]) {
        expect(doc.querySelector(landmark), landmark).not.toBeNull();
      }
      // A preview link's banner comes first; the skip link right after it.
      const skip =
        testCase.previewLink === true
          ? doc.body.firstElementChild?.nextElementSibling
          : doc.body.firstElementChild;
      expect(skip?.getAttribute("href")).toBe("#main");
      expect(doc.getElementById("main")?.tagName).toBe("MAIN");
    });

    it("puts <meta charset> first in the head, within the page's first 200 bytes", () => {
      const html = rendered.get(name) ?? "";
      const first = page(name).head.firstElementChild;

      expect(first?.tagName).toBe("META");
      expect(first?.getAttribute("charset")).toBe("utf-8");
      const offset = Buffer.from(html).indexOf("<meta charSet=");
      expect(offset).toBeGreaterThan(0);
      expect(offset).toBeLessThan(200);
    });

    it("sets the theme's properties in a style block after the charset and viewport tags", () => {
      const doc = page(name);
      const head = [...doc.head.children];
      const theme = doc.head.querySelector("style[data-theme]");
      const viewport = doc.head.querySelector('meta[name="viewport"]');

      // React may move the title or a preload link ahead of the style
      // blocks, but never ahead of these two.
      expect(head[0]?.hasAttribute("charset")).toBe(true);
      expect(head[1]).toBe(viewport);
      expect(theme === null ? -1 : head.indexOf(theme)).toBeGreaterThan(1);
      expect(theme?.textContent).toBe(
        themeCss(":root", testCase.site.theme.id, testCase.site.theme),
      );
      expect(doc.querySelectorAll("style")).toHaveLength(2);
    });

    it("styles only through theme properties: no hex colour, no inline style", () => {
      const doc = page(name);

      expect(doc.querySelector("style[data-css]")?.textContent).not.toMatch(
        HEX,
      );
      for (const element of doc.querySelectorAll("[class]")) {
        expect(element.getAttribute("class")).not.toMatch(HEX);
        expect(element.getAttribute("class")).not.toContain("[");
      }
      const styled = [...doc.querySelectorAll("[style]")].map((element) =>
        element.tagName.toLowerCase(),
      );
      expect(styled).toEqual([]);
    });

    it("makes every link and control a 44px tap target, tall and wide", () => {
      // A field outside the tab order is the quote form's hidden honeypot.
      const controls = page(name).querySelectorAll(
        'a, summary, button, textarea, select, input:not([tabindex="-1"])',
      );
      for (const element of controls) {
        expect(element.classList.contains("min-h-tap"), element.outerHTML).toBe(
          true,
        );
        expect(element.classList.contains("min-w-tap"), element.outerHTML).toBe(
          true,
        );
      }
    });

    it("keeps visually hidden text inside any scroll container it sits in", () => {
      expect(hiddenTextEscapingScroll(page(name))).toEqual([]);
    });

    it("never draws two neighbouring sections on the same tone", () => {
      const tones = [...page(name).querySelectorAll("main > section")].map(
        (section) => section.getAttribute("data-tone"),
      );
      // A call to action band keeps its own treatment and does not count.
      const counted = tones.filter((tone) => tone !== "band");

      expect(tones.every((tone) => tone !== null)).toBe(true);
      expect(counted[0] ?? "background").toBe("background");
      for (const [index, tone] of counted.entries()) {
        expect(["background", "surface"]).toContain(tone);
        if (index > 0) expect(tone, String(index)).not.toBe(counted[index - 1]);
      }
    });

    it("holds the primary action once in a bar for phones, and not in the phone header", () => {
      const doc = page(name);
      const bars = doc.querySelectorAll("[data-action-bar]");
      const bar = bars[0];
      const inHeader = doc.querySelector("header [data-header-action]");

      expect(bars).toHaveLength(1);
      // Fixed to the bottom on phones only; gone from md up and in print.
      for (const expected of [
        "fixed",
        "bottom-0",
        "inset-x-0",
        "bg-background",
        "border-t",
        "action-bar",
        "md:hidden",
        "print:hidden",
      ]) {
        expect(bar?.classList.contains(expected), expected).toBe(true);
      }
      expect(bar?.closest("footer")).not.toBeNull();
      expect(doc.querySelector("footer")?.classList.contains("pb-bar")).toBe(
        true,
      );
      // One action: a full-width button, or its placeholder badge in preview.
      const action = bar?.querySelector("a, [data-placeholder]");
      expect(bar?.children).toHaveLength(1);
      expect(action).not.toBeNull();
      if (action?.tagName === "A") {
        expect(action.classList.contains("w-full")).toBe(true);
        expect(action.classList.contains("bg-button-background")).toBe(true);
        // The same target as the header's button.
        expect(action.getAttribute("href")).toBe(
          inHeader?.querySelector("a")?.getAttribute("href"),
        );
      }
      // The header keeps its button from md up only.
      expect(inHeader?.className).toBe("hidden md:block");
      expect(
        [...doc.querySelectorAll("header a")].filter(
          (link) =>
            link.classList.contains("bg-button-background") &&
            link.closest("[data-header-action]") === null,
        ),
      ).toEqual([]);
    });

    it("sticks the header to the top from md up, on a solid background", () => {
      const header = page(name).querySelector("header");
      const wordmark = header?.querySelector("a");

      for (const expected of [
        "md:sticky",
        "md:top-0",
        "bg-background",
        "border-b",
      ]) {
        expect(header?.classList.contains(expected), expected).toBe(true);
      }
      expect(header?.classList.contains("sticky")).toBe(false);
      // In the heading's voice at subheading size: the theme's small-heading
      // face, which is the body face in bold where the display face is for
      // large headings only (editorial).
      expect(wordmark?.classList.contains("small-heading")).toBe(true);
      expect(wordmark?.className).not.toMatch(/truncate|overflow-hidden/);
    });

    it("defines every custom property it reads", () => {
      expect(undefinedProperties(page(name))).toEqual([]);
    });

    it("gives the action bar, the footer's padding and the scroll padding one height", () => {
      const css =
        page(name).querySelector("style[data-css]")?.textContent ?? "";

      expect(css).toMatch(/--bar-height:\s*calc\(/);
      expect(css).toMatch(/\.action-bar\{[^}]*height:var\(--bar-height\)/);
      expect(css).toMatch(/\.pb-bar\{[^}]*padding-bottom:var\(--bar-height\)/);
      expect(css).toMatch(/scroll-padding-bottom:var\(--bar-height\)/);
      expect(css).not.toContain("--spacing-");
    });

    it("hides every icon from screen readers", () => {
      const icons = [...page(name).querySelectorAll("svg")];

      for (const icon of icons) {
        expect(icon.getAttribute("aria-hidden"), icon.outerHTML).toBe("true");
        expect(icon.querySelector("title, script, use, image")).toBeNull();
      }
      expect(icons.length).toBeGreaterThan(0);
    });

    it("sends no script, but the hero video script where the hero has a background video", () => {
      const doc = page(name);
      const current = testCase.site.pages.find(
        ({ slug }) => slug === testCase.slug,
      );
      const heroVideo =
        current !== undefined &&
        backgroundVideo(testCase.site, current) !== null;

      expect(scriptProblems(doc, { heroVideo, structuredData: false })).toEqual(
        [],
      );
      expect(rendered.get(name)?.match(/<script/gi) ?? []).toHaveLength(
        heroVideo ? 1 : 0,
      );
    });

    it("has the link-preview tags, from the page's SEO fields and the business's name", () => {
      const doc = page(name);
      const current = testCase.site.pages.find(
        ({ slug }) => slug === testCase.slug,
      );

      expect(socialTags(doc)).toEqual([
        ["og:title", current?.seo.title],
        ["og:description", current?.seo.description],
        ["og:type", "website"],
        ["og:site_name", testCase.site.business.name],
        ["twitter:card", "summary"],
      ]);
    });

    it("has the preview banner and the robots meta only for a preview link", () => {
      const doc = page(name);
      const banners = doc.querySelectorAll("[data-preview-banner]");
      const robots = doc.querySelectorAll('meta[name="robots"]');

      if (testCase.previewLink !== true) {
        expect(banners).toHaveLength(0);
        expect(robots).toHaveLength(0);
        return;
      }
      const banner = banners[0];
      const header = doc.querySelector("body > header");
      expect(banners).toHaveLength(1);
      expect(banner?.tagName).toBe("ASIDE");
      expect(banner?.getAttribute("aria-label")).toBe("Preview notice");
      expect(banner?.getAttribute("role")).toBeNull();
      expect(banner?.getAttribute("aria-live")).toBeNull();
      expect(banner?.textContent).toBe("Preview by Taban Digital");
      expect(doc.body.firstElementChild).toBe(banner);
      expect(header).not.toBeNull();
      expect(
        (banner?.compareDocumentPosition(header as Node) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(banner?.querySelector(FOCUSABLE)).toBeNull();
      expect(doc.body.querySelector(FOCUSABLE)?.getAttribute("href")).toBe(
        "#main",
      );
      expect(robots).toHaveLength(1);
      expect(robots[0]?.parentElement?.tagName).toBe("HEAD");
      expect(robots[0]?.getAttribute("content")).toBe("noindex, nofollow");
    });
  },
);

describe("the classes a page uses", () => {
  it("all produce CSS: none fall outside the theme tokens", async () => {
    const used = new Set<string>();
    for (const name of rendered.keys()) {
      for (const element of page(name).querySelectorAll("[class]")) {
        for (const name of element.classList) used.add(name);
      }
    }
    const baseline = await buildCss([]);

    for (const name of used) {
      expect((await buildCss([name])).length, name).toBeGreaterThan(
        baseline.length,
      );
    }
  }, 30_000);

  it("are in the page's CSS, and a class the page does not use is not", async () => {
    // The badge's accent fill appears only where a placeholder is shown.
    expect(await buildCss(["bg-accent"])).toContain(".bg-accent");
    const plain = await render(loadSample("minimal"));
    const marked = await render(loadSample("full"));

    expect(plain).toContain('class="mx-auto max-w-content');
    expect(plain).toContain(".max-w-content");
    expect(plain).not.toContain("bg-accent");
    expect(marked).toContain(".bg-accent");
  });
});

describe("a primary colour override", () => {
  it.each(["clean", "warm", "bold"] as const)(
    "reaches the %s theme's style block, and the charset tag still comes first",
    async (id) => {
      const site = loadSample("minimal");
      site.theme = { id, primary_colour: "#0B5D1E" };

      const html = await render(site, "", "publish");
      const doc = parse(html);

      expect(doc.querySelector("style[data-theme]")?.textContent).toContain(
        "--color-primary:#0b5d1e;",
      );
      expect(doc.documentElement.hasAttribute("style")).toBe(false);
      expect(doc.head.firstElementChild?.getAttribute("charset")).toBe("utf-8");
      expect(Buffer.from(html).indexOf("<meta charSet=")).toBeLessThan(200);
    },
  );

  it("is refused if it is not a hex colour, before it can reach the page", async () => {
    const site = loadSample("minimal");
    site.theme = {
      id: "clean",
      primary_colour: "red;}</style><script>alert(1)</script>",
    };

    await expect(render(site, "", "publish")).rejects.toThrow(
      /must be written as #rrggbb/,
    );
  });
});

describe("renderPage", () => {
  it("refuses to publish the full sample, naming its first placeholder", async () => {
    const site = loadSample("full");

    await expect(render(site, "", "publish")).rejects.toThrow(
      new UnpublishablePlaceholderError(
        "business.service_areas[2]",
        "Owner to confirm the third service area",
      ),
    );
  });

  it("renders a tagline containing a script tag as text", async () => {
    const site = loadSample("minimal");
    site.business.tagline = "<script>alert(1)</script>";

    const html = await render(site);

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(
      scriptProblems(parse(html), { heroVideo: false, structuredData: false }),
    ).toEqual([]);
  });

  it("builds the navigation from the pages, in order", async () => {
    const site = loadSample("full");
    const doc = parse(await render(site));

    const labels = [...doc.querySelectorAll('nav[aria-label="Main"] a')].map(
      (link) => link.textContent,
    );

    expect(labels).toEqual(site.pages.map((target) => target.nav_label));
    expect(
      doc.querySelector('nav[aria-label="Main"] [aria-current="page"]')
        ?.textContent,
    ).toBe("Home");
  });

  it("leaves a hidden section out", async () => {
    const site = loadSample("full");
    const services = site.pages[0].sections.find(
      (section) => section.id === "services",
    );
    if (services) services.hidden = true;

    const doc = parse(await render(site));

    expect(doc.getElementById("services")).toBeNull();
    expect(doc.getElementById("about")).not.toBeNull();
  });

  it("makes the first visible section's heading the h1 when the first is hidden", async () => {
    const site = loadSample("full");
    site.pages[0].sections[0].hidden = true;

    const doc = parse(await render(site));

    expect(doc.getElementById("hero")).toBeNull();
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelector("h1")?.id).toBe("highlights-heading");
    expect(doc.getElementById("about-heading")?.tagName).toBe("H2");
  });

  it("gives a heading-less section a heading for screen readers", async () => {
    const site = loadSample("full");
    const gallery = site.pages[0].sections.find(
      (section) => section.type === "gallery",
    );
    if (gallery?.type === "gallery") gallery.heading = null;

    const doc = parse(await render(site));

    const heading = doc.getElementById("gallery-heading");
    expect(heading?.textContent).toBe("Gallery");
    expect(heading?.className).toBe("sr-only");
  });

  it("refuses an unknown page", async () => {
    await expect(render(loadSample("minimal"), "nowhere")).rejects.toThrow(
      'No page with slug "nowhere". The site\'s pages are "".',
    );
  });

  it("shows the year from the render context in the footer", async () => {
    const doc = parse(await render(loadSample("minimal")));

    expect(doc.querySelector("footer")?.textContent).toContain(
      "© 2026 Fictional Falls Plumbing",
    );
  });
});
