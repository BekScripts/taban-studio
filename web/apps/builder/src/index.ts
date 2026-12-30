/**
 * The static site builder: a site file and a media folder in, a folder any
 * static host can serve out (ADR 0011).
 *
 * `buildSite` validates the site file with Python's parser, renders every
 * page with `@taban/sections`, writes the images at several widths, copies
 * the videos and the theme's fonts, and adds a default icon, `sitemap.xml` and `robots.txt`. `make build-site`
 * runs it through `src/cli.ts`.
 */
export { buildSite } from "./build.ts";
export type { BuildOptions, BuildResult } from "./build.ts";
export { buildCatalog } from "./catalog.ts";
export type { CatalogBuildOptions, CatalogBuildResult } from "./catalog.ts";
export { BuildError } from "./errors.ts";
export type { BuildReason, BuildReasonCode } from "./errors.ts";
export { IMAGE_WIDTHS } from "./media.ts";
export type { StandIn } from "./media.ts";
export type { BuildReport } from "./report.ts";
export { validateWithPython } from "./validate.ts";
export type { SiteFileValidator } from "./validate.ts";
