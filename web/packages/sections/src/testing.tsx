/**
 * Shared test helpers: the sample site files, the theme and mode matrix,
 * and rendering a block outside `renderPage`. Not exported by the package.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { themes } from "@taban/site-types";
import type { SiteFile, ThemeId } from "@taban/site-types";

import { RenderStateContext, SectionPositionContext } from "./context.tsx";
import type { RenderMode, SectionPosition } from "./context.tsx";
import { fakeMediaResolver, fakeVideoResolver } from "./fake-media.ts";
import { HERO_VIDEO_SCRIPT } from "./hero-video-script.ts";
import { withLayoutsShifted, withOtherLayouts } from "./layouts.ts";
import { indexPlaceholders } from "./placeholders.ts";
import { renderPage } from "./render.tsx";

// A path, not a URL object: DOM test environments replace the global URL.
const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

export const THEME_IDS = Object.keys(themes) as ThemeId[];

/** A fresh copy of a valid sample from `contracts/examples/valid/`. */
export function loadSample(name: "minimal" | "full"): SiteFile {
  const path = join(root, "contracts/examples/valid", `${name}.json`);
  return JSON.parse(readFileSync(path, "utf8")) as SiteFile;
}

/**
 * The sample in another theme. Its colour overrides are kept only in its own
 * theme: they were validated against that theme's backgrounds alone.
 */
export function inTheme(site: SiteFile, id: ThemeId): SiteFile {
  return { ...site, theme: site.theme.id === id ? site.theme : { id } };
}

/** The fixture sites' folder names, from `fixtures/sites/`. */
export function fixtureSlugs(): string[] {
  return readdirSync(join(root, "fixtures/sites"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** A fresh copy of a fixture site: complete, with no placeholders. */
export function loadFixture(slug: string): SiteFile {
  const path = join(root, "fixtures/sites", slug, "site.json");
  return JSON.parse(readFileSync(path, "utf8")) as SiteFile;
}

export interface RenderCase {
  readonly name: string;
  readonly site: SiteFile;
  readonly slug: string;
  readonly mode: RenderMode;
  /** Rendered for a preview link: with the banner and the robots meta. */
  readonly previewLink?: boolean;
}

/**
 * The samples the page checks run over: both valid samples, the full
 * sample with every section switched to its other layout, so both layouts
 * of every section type are covered, and the three fixture sites, which
 * hold realistic amounts of content (a carousel with more cards than fit).
 */
function samples(): (readonly [string, SiteFile, readonly RenderMode[]])[] {
  const full = loadSample("full");
  return [
    ["minimal", loadSample("minimal"), ["preview", "publish"]],
    ["full", full, ["preview"]],
    ["full (other layouts)", withOtherLayouts(full), ["preview"]],
    // A type with three layouts needs a second step to show its third.
    ["full (third layouts)", withLayoutsShifted(full, 2), ["preview"]],
    ...fixtureSlugs().map(
      (slug) =>
        [`fixture ${slug}`, loadFixture(slug), ["publish"]] as [
          string,
          SiteFile,
          RenderMode[],
        ],
    ),
  ];
}

/**
 * Every page of every sample in every theme in preview, and the minimal
 * sample and the fixtures in every theme in publish. The full sample holds placeholders,
 * so it cannot render in publish. Then every fixture page again, in its
 * own theme, in preview for a preview link, with the banner and the robots
 * meta. One theme each keeps the suite's time and memory down;
 * `preview-link.test.ts` checks the banner itself in every theme.
 */
export function renderCases(): RenderCase[] {
  const cases: RenderCase[] = [];
  for (const [label, sample, modes] of samples()) {
    for (const id of THEME_IDS) {
      const site = inTheme(sample, id);
      for (const page of site.pages) {
        for (const mode of modes) {
          const slug = page.slug || "home";
          cases.push({
            name: `${label} /${slug} in ${id}, ${mode}`,
            site,
            slug: page.slug,
            mode,
          });
        }
      }
    }
  }
  for (const fixture of fixtureSlugs()) {
    const site = loadFixture(fixture);
    for (const page of site.pages) {
      cases.push({
        name: `fixture ${fixture} /${page.slug || "home"} in ${site.theme.id}, preview link`,
        site,
        slug: page.slug,
        mode: "preview",
        previewLink: true,
      });
    }
  }
  return cases;
}

/**
 * Renders a page with the fake media resolver and a fixed year, and with
 * the structured data when `structuredData` is true, and the preview
 * banner and robots meta when `previewLink` is true.
 */
export function render(
  site: SiteFile,
  slug = "",
  mode: RenderMode = "preview",
  structuredData = false,
  previewLink = false,
): Promise<string> {
  return renderPage(site, slug, {
    mode,
    resolveMedia: fakeMediaResolver(site),
    resolveVideo: fakeVideoResolver(site),
    year: 2026,
    ...(structuredData && { structuredData }),
    ...(previewLink && { previewLink }),
  });
}

/** Renders one of `renderCases()`. */
export function renderCase(testCase: RenderCase): Promise<string> {
  return render(
    testCase.site,
    testCase.slug,
    testCase.mode,
    false,
    testCase.previewLink === true,
  );
}

/** The scripts a page is expected to carry. */
export interface ExpectedScripts {
  /** The hero video script (ADR 0015), on a page with a background video. */
  readonly heroVideo: boolean;
  /** The structured data's one data block, when the caller asked for it. */
  readonly structuredData: boolean;
}

function isHeroVideoScript(script: Element): boolean {
  return (
    script.getAttributeNames().join(" ") === "data-hero-video" &&
    script.textContent === HERO_VIDEO_SCRIPT
  );
}

/**
 * The structured data's block: in the head, with exactly its type and
 * marker and nothing else (no `src`), and text that parses as JSON. Any
 * other `type`, even one a browser would not run, is not it.
 */
function isStructuredData(script: Element): boolean {
  if (
    script.parentElement?.tagName !== "HEAD" ||
    script.getAttributeNames().sort().join(" ") !==
      "data-structured-data type" ||
    script.getAttribute("type") !== "application/ld+json"
  ) {
    return false;
  }
  try {
    JSON.parse(script.textContent);
    return true;
  } catch {
    return false;
  }
}

/**
 * Every way a page's scripts differ from the ones expected: the hero video
 * script where the page has a background video, and the structured data's
 * block where asked for, each exactly once. Any other script is a problem,
 * whatever its type. Empty when all is well.
 */
export function scriptProblems(
  doc: Document,
  expected: ExpectedScripts,
): string[] {
  const problems: string[] = [];
  let heroVideo = 0;
  let structuredData = 0;
  for (const script of doc.querySelectorAll("script")) {
    if (expected.heroVideo && heroVideo === 0 && isHeroVideoScript(script)) {
      heroVideo += 1;
    } else if (
      expected.structuredData &&
      structuredData === 0 &&
      isStructuredData(script)
    ) {
      structuredData += 1;
    } else {
      problems.push(`unexpected: ${script.outerHTML.slice(0, 120)}`);
    }
  }
  if (expected.heroVideo && heroVideo === 0) {
    problems.push("missing: the hero video script");
  }
  if (expected.structuredData && structuredData === 0) {
    problems.push("missing: the structured data");
  }
  return problems;
}

/** Classes that make an element a containing block for absolute children. */
const POSITIONED = ["relative", "absolute", "fixed", "sticky"];

/**
 * Visually hidden elements that would escape a scroll container. Hidden
 * text (`sr-only`) is absolutely positioned, so inside a container that
 * scrolls sideways it needs a positioned ancestor at or inside that
 * container; otherwise the hidden text of off-screen items is laid out
 * against the page and widens it. jsdom has no layout, so this checks the
 * structure. Returns a description of each offender; empty when all is well.
 */
export function hiddenTextEscapingScroll(doc: Document): string[] {
  const escaping: string[] = [];
  for (const container of doc.querySelectorAll(
    ".overflow-x-auto, .overflow-x-scroll, .overflow-auto, .overflow-scroll",
  )) {
    for (const hidden of container.querySelectorAll(".sr-only")) {
      let ancestor: Element | null = hidden.parentElement;
      let held = false;
      while (ancestor !== null && !held) {
        held = POSITIONED.some((name) => ancestor?.classList.contains(name));
        if (ancestor === container) break;
        ancestor = ancestor.parentElement;
      }
      if (!held) {
        escaping.push(
          `"${hidden.textContent}" in <${container.tagName.toLowerCase()} class="${container.className}">`,
        );
      }
    }
  }
  return escaping;
}

/**
 * Custom properties a page reads but never defines. A declaration that
 * reads an undefined property is invalid and silently dropped by the
 * browser, so the rule simply does nothing: the bug shows only in a real
 * layout. A `var()` with a fallback is left out, since it still resolves.
 * Returns the names, sorted; empty when all is well.
 */
export function undefinedProperties(doc: Document): string[] {
  const css = [...doc.querySelectorAll("style")]
    .map((style) => style.textContent)
    .join("\n");
  const defined = new Set(
    [...css.matchAll(/(?:^|[{;\s])(--[A-Za-z0-9_-]+)\s*:/g)].map(
      (match) => match[1],
    ),
  );
  for (const match of css.matchAll(/@property\s+(--[A-Za-z0-9_-]+)/g)) {
    defined.add(match[1]);
  }
  const used = [...css.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)\s*\)/g)].map(
    (match) => match[1] ?? "",
  );
  return [...new Set(used)].filter((name) => !defined.has(name)).sort();
}

export interface BlockOptions {
  readonly site?: SiteFile;
  readonly mode?: RenderMode;
  /** The enclosing section, or null for none. */
  readonly position?: SectionPosition | null;
}

/** Renders a block as it would render inside a page, on the first page. */
export function renderBlock(
  node: ReactNode,
  options: BlockOptions = {},
): string {
  const site = options.site ?? loadSample("full");
  const state = {
    site,
    page: site.pages[0],
    context: {
      mode: options.mode ?? "preview",
      resolveMedia: fakeMediaResolver(site),
      resolveVideo: fakeVideoResolver(site),
    },
    placeholders: indexPlaceholders(site),
  };
  return renderToStaticMarkup(
    <RenderStateContext value={state}>
      <SectionPositionContext value={options.position ?? null}>
        {node}
      </SectionPositionContext>
    </RenderStateContext>,
  );
}

/**
 * Every link-preview tag in a page's head (`og:…` by `property`,
 * `twitter:…` by `name`), in order, as name and content pairs.
 */
export function socialTags(doc: Document): [string, string | null][] {
  const tags = doc.head.querySelectorAll(
    'meta[property^="og:"], meta[name^="twitter:"]',
  );
  return [...tags].map((tag) => [
    tag.getAttribute("property") ?? tag.getAttribute("name") ?? "",
    tag.getAttribute("content"),
  ]);
}
