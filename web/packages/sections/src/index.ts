/**
 * The section library for Solise Digitals sites.
 *
 * `renderPage` turns one page of a site file into a static HTML document,
 * with no client JavaScript, styled only through the theme's CSS custom
 * properties (ADR 0010). The theme's properties are exported too.
 *
 * This file is the package's public entry point: consumers import from
 * `@solise/sections` only. Value imports carry their `.ts` or `.tsx`
 * extension so that Node scripts can run the package without a build step.
 */
export { renderPage } from "./render.tsx";
export type {
  MediaResolver,
  RenderContext,
  RenderMode,
  ResolvedImage,
} from "./context.tsx";
export {
  isPlaceholder,
  placeholderLocations,
  UnpublishablePlaceholderError,
} from "./placeholders.ts";
export type { Fillable, PlaceholderLocation } from "./placeholders.ts";
export { resolveColours, themeVariables } from "./theme.ts";
export type { CssProperty, ThemeOverrides, ThemeVariables } from "./theme.ts";

/** Names the sections the library provides. Empty until task 1.3b. */
export const sectionNames: readonly string[] = [];
