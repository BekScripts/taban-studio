/**
 * The section library for Taban Studio sites.
 *
 * `renderPage` turns one page of a site file into a static HTML document,
 * with no client JavaScript, styled only through the theme's CSS custom
 * properties (ADR 0010). The theme's properties are exported too.
 *
 * This file is the package's public entry point: consumers import from
 * `@taban/sections` only. Value imports carry their `.ts` or `.tsx`
 * extension so that Node scripts can run the package without a build step.
 */
export { renderCatalog } from "./catalog.tsx";
export type { CatalogOptions, CatalogPage, CatalogSource } from "./catalog.tsx";
export { FONT_FILES, fontCss, fontFilePath, themeFontFiles } from "./fonts.ts";
export type { FontFace, FontFile, FontResolver } from "./fonts.ts";
export { renderPage } from "./render.tsx";
export type {
  MediaResolver,
  PreviewFrame,
  RenderContext,
  RenderMode,
  ResolvedImage,
  ResolvedCaptions,
  ResolvedVideo,
  VideoResolver,
} from "./context.tsx";
export {
  isPlaceholder,
  placeholderLocations,
  UnpublishablePlaceholderError,
} from "./placeholders.ts";
export type { Fillable, PlaceholderLocation } from "./placeholders.ts";
export { pageHref } from "./format.ts";
export { standInMedia } from "./stand-in-media.ts";
export { HERO_VIDEO_SCRIPT } from "./hero-video-script.ts";
export { backgroundVideo } from "./media.ts";
export { resolveColours, themeCss, themeVariables } from "./theme.ts";
export type { CssProperty, ThemeOverrides, ThemeVariables } from "./theme.ts";

/**
 * The section types the library draws: every type the site file schema
 * declares. A test holds this list to the schema.
 */
export const sectionNames: readonly string[] = [
  "hero",
  "highlights",
  "services",
  "about",
  "reviews",
  "gallery",
  "service_area_hours",
  "cta_band",
  "quote_form",
  "booking",
  "faq",
  "location",
  "price_list",
  "team",
  "video",
  "before_after",
];
