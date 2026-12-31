import { renderToStaticMarkup } from "react-dom/server";
import type { SiteFile } from "@taban/site-types";

import { RenderStateContext } from "./context.tsx";
import type { RenderContext, RenderState } from "./context.tsx";
import { buildCss, classNamesIn } from "./css/build.ts";
import { fontCss } from "./fonts.ts";
import { HERO_VIDEO_SCRIPT, HERO_VIDEO_SLOT } from "./hero-video-script.ts";
import { indexPlaceholders } from "./placeholders.ts";
import { CSS_SLOT, Document, THEME_SLOT } from "./shell/document.tsx";
import { siteOrigin } from "./site-url.ts";
import {
  STRUCTURED_DATA_SLOT,
  structuredDataScript,
} from "./structured-data.ts";
import { themeCss } from "./theme.ts";

/** The caller's context, its `siteUrl` checked and written as an origin. */
function checkedContext(context: RenderContext): RenderContext {
  if (context.siteUrl === undefined) return context;
  if (context.mode !== "publish") {
    throw new Error(
      "siteUrl is for publish renders only: a preview never carries the site's address.",
    );
  }
  return { ...context, siteUrl: siteOrigin(context.siteUrl) };
}

/**
 * Renders one page of a site file as a complete, static HTML document: no
 * JavaScript but the hero video script on a page with a background video
 * (ADR 0015), every style from the theme's custom properties, and the CSS for
 * exactly the classes the page uses inlined in the head. With
 * `structuredData` set, the head also carries the business's structured
 * data, a JSON-LD block that never runs. With `siteUrl` set, the head names
 * the page's own address and its link-preview image. With `previewLink` set,
 * the page carries the preview banner and a robots meta tag that keeps it out
 * of search engines. The theme's properties are a `:root` rule in the head,
 * after `<meta charset>`.
 *
 * @param site - A site file that has passed validation in taban-domain.
 * @param pageSlug - The page to render: `""` for the home page.
 * @param options - Preview or publish, and how to resolve media ids.
 * @returns The document, starting with `<!doctype html>`.
 * @throws Error if `previewLink` is set in publish mode.
 * @throws Error if `siteUrl` is set in preview mode, or is not exactly an
 *   `https://` origin, or the page's `seo` image is not on it.
 * @throws Error if the site has no page with that slug.
 * @throws UnpublishablePlaceholderError in publish mode, at the first
 *   placeholder the page renders, naming its location in the site file.
 */
export async function renderPage(
  site: SiteFile,
  pageSlug: string,
  options: RenderContext,
): Promise<string> {
  const context = checkedContext(options);
  if (context.previewLink === true && context.mode === "publish") {
    throw new Error(
      "previewLink is for preview renders only: a published page never carries the preview banner or the noindex tag.",
    );
  }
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
  // The font rules come first: they are needed before any text is drawn.
  const fonts =
    context.resolveFont === undefined
      ? ""
      : fontCss([site.theme.id], context.resolveFont);
  const theme = fonts + themeCss(":root", site.theme.id, site.theme);
  const document = markup
    .replace(THEME_SLOT, () => `<style data-theme="">${theme}</style>`)
    .replace(CSS_SLOT, () => `<style data-css="">${css}</style>`)
    .replace(
      HERO_VIDEO_SLOT,
      () => `<script data-hero-video="">${HERO_VIDEO_SCRIPT}</script>`,
    )
    // Present only when the caller asked for it. React has escaped every
    // site file value in the markup, so no text can look like the slot, and
    // jsonForScript leaves no `<` in the data.
    .replace(STRUCTURED_DATA_SLOT, () =>
      structuredDataScript(site, context.siteUrl),
    );
  return `<!doctype html>${document}`;
}
