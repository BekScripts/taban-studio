/**
 * Shared test helpers: the sample site files, the theme and mode matrix,
 * and rendering a block outside `renderPage`. Not exported by the package.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { themes } from "@solise/site-types";
import type { SiteFile, ThemeId } from "@solise/site-types";

import { RenderStateContext, SectionPositionContext } from "./context.tsx";
import type { RenderMode, SectionPosition } from "./context.tsx";
import { fakeMediaResolver, fakeVideoResolver } from "./fake-media.ts";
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
 * so it cannot render in publish.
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
  return cases;
}

/** Renders a page with the fake media resolver and a fixed year. */
export function render(
  site: SiteFile,
  slug = "",
  mode: RenderMode = "preview",
): Promise<string> {
  return renderPage(site, slug, {
    mode,
    resolveMedia: fakeMediaResolver(site),
    resolveVideo: fakeVideoResolver(site),
    year: 2026,
  });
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
