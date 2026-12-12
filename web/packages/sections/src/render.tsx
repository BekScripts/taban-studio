import { renderToStaticMarkup } from "react-dom/server";
import type { SiteFile } from "@solise/site-types";

import { RenderStateContext } from "./context.tsx";
import type { RenderContext, RenderState } from "./context.tsx";
import { buildCss, classNamesIn } from "./css/build.ts";
import { indexPlaceholders } from "./placeholders.ts";
import { CSS_SLOT, Document } from "./shell/document.tsx";

/**
 * Renders one page of a site file as a complete, static HTML document: no
 * JavaScript, every style from the theme's custom properties, and the CSS for
 * exactly the classes the page uses inlined in the head.
 *
 * @param site - A site file that has passed validation in solise-domain.
 * @param pageSlug - The page to render: `""` for the home page.
 * @param context - Preview or publish, and how to resolve media ids.
 * @returns The document, starting with `<!doctype html>`.
 * @throws Error if the site has no page with that slug.
 * @throws UnpublishablePlaceholderError in publish mode, at the first
 *   placeholder the page renders, naming its location in the site file.
 */
export async function renderPage(
  site: SiteFile,
  pageSlug: string,
  context: RenderContext,
): Promise<string> {
  const page = site.pages.find((candidate) => candidate.slug === pageSlug);
  if (page === undefined) {
    const slugs = site.pages.map((candidate) => JSON.stringify(candidate.slug));
    throw new Error(
      `No page with slug ${JSON.stringify(pageSlug)}. The site's pages are ${slugs.join(", ")}.`,
    );
  }
  const state: RenderState = {
    site,
    page,
    context,
    placeholders: indexPlaceholders(site),
  };
  const markup = renderToStaticMarkup(
    <RenderStateContext value={state}>
      <Document />
    </RenderStateContext>,
  );
  const css = await buildCss(classNamesIn(markup));
  return `<!doctype html>${markup.replace(CSS_SLOT, () => `<style>${css}</style>`)}`;
}
