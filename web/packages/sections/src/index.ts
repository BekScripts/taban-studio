/**
 * Section components and themes for Solise Digitals sites.
 *
 * This file is the package's public entry point: consumers import from
 * `@solise/sections` only. Sections arrive in task 1.3; the theme's CSS
 * custom properties are here now. Value imports carry the `.ts` extension so
 * that Node can run the preview script without a build step.
 */
export { resolveColours, themeVariables } from "./theme.ts";
export type { CssProperty, ThemeOverrides, ThemeVariables } from "./theme.ts";

/** Names the sections the library provides. Empty until task 1.3. */
export const sectionNames: readonly string[] = [];
