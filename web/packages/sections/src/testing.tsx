/**
 * Shared test helpers: the sample site files, the theme and mode matrix,
 * and rendering a block outside `renderPage`. Not exported by the package.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { themes } from "@solise/site-types";
import type { SiteFile, ThemeId } from "@solise/site-types";

import { RenderStateContext, SectionPositionContext } from "./context.tsx";
import type { RenderMode, SectionPosition } from "./context.tsx";
import { fakeMediaResolver } from "./fake-media.ts";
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

export interface RenderCase {
  readonly name: string;
  readonly site: SiteFile;
  readonly slug: string;
  readonly mode: RenderMode;
}

/**
 * Every page of both samples in every theme in preview, and the minimal
 * sample in every theme in publish. The full sample holds placeholders, so
 * it cannot render in publish.
 */
export function renderCases(): RenderCase[] {
  const cases: RenderCase[] = [];
  for (const sample of ["minimal", "full"] as const) {
    for (const id of THEME_IDS) {
      const site = inTheme(loadSample(sample), id);
      for (const page of site.pages) {
        const modes: RenderMode[] =
          sample === "minimal" ? ["preview", "publish"] : ["preview"];
        for (const mode of modes) {
          const slug = page.slug || "home";
          cases.push({
            name: `${sample} /${slug} in ${id}, ${mode}`,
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
    year: 2026,
  });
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
