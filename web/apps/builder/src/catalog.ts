/**
 * Builds the section catalog from the fixture sites: every section type in
 * every layout and theme, for judging design work on a phone. The pages are
 * drawn by `renderCatalog` in `@solise/sections`; this validates the
 * fixtures, prepares their media and writes the folder.
 */
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  FONT_FILES,
  renderCatalog,
  UnpublishablePlaceholderError,
} from "@solise/sections";
import type { CatalogSource } from "@solise/sections";

import { BuildError } from "./errors.ts";
import { prepareFonts } from "./fonts.ts";
import { prepareMedia, resolvers } from "./media.ts";
import type { OutputFile } from "./media.ts";
import { writeOutput } from "./output.ts";
import { robotsTxt } from "./sitemap.ts";
import { validateWithPython } from "./validate.ts";
import type { SiteFileValidator } from "./validate.ts";

export interface CatalogBuildOptions {
  /** The folder of fixture sites: one `<slug>/site.json` with `media/` each. */
  readonly fixturesDir: string;
  /** The folder to write. Whatever is there is replaced. */
  readonly outDir: string;
  /** The copyright year in full-page views. Defaults to the current year. */
  readonly year?: number;
  /** How each site file is validated. Defaults to Python's parser. */
  readonly validate?: SiteFileValidator;
}

export interface CatalogBuildResult {
  readonly outDir: string;
  /** Every file written, as a path inside the output folder, sorted. */
  readonly files: readonly string[];
}

/**
 * Builds the catalog. Each fixture is validated, and all of its media is
 * prepared as in a site build: the catalog shows sections in layouts the
 * fixture itself may not use. The output folder is replaced only once every
 * page is rendered.
 *
 * @throws BuildError if there are no fixtures, a fixture is invalid or holds
 *   a placeholder, or a media file is missing or unsafe.
 */
export async function buildCatalog(
  options: CatalogBuildOptions,
): Promise<CatalogBuildResult> {
  const fixturesDir = resolve(options.fixturesDir);
  const outDir = resolve(options.outDir);
  const validate = options.validate ?? validateWithPython;
  let slugs: string[];
  try {
    slugs = (await readdir(fixturesDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    throw new BuildError(`The fixtures folder ${fixturesDir} does not exist.`);
  }
  if (slugs.length === 0) {
    throw new BuildError(`No fixture sites in ${fixturesDir}.`);
  }

  const files = new Map<string, OutputFile>();
  const sources: CatalogSource[] = [];
  for (const slug of slugs) {
    const site = await validate(join(fixturesDir, slug, "site.json"));
    const prepared = await prepareMedia(
      site,
      join(fixturesDir, slug, "media"),
      (site.media ?? []).map((asset) => asset.id),
    );
    // File names carry a hash of their contents, so two fixtures can only
    // share a name when they share the file.
    for (const file of prepared.files) files.set(file.path, file);
    sources.push({ slug, site, ...resolvers(prepared) });
  }

  // The catalog shows every theme, so it holds every font file.
  const fonts = await prepareFonts(FONT_FILES);
  for (const file of fonts.files) files.set(file.path, file);

  const encoder = new TextEncoder();
  try {
    const pages = await renderCatalog(sources, {
      resolveFont: fonts.resolveFont,
      ...(options.year !== undefined && { year: options.year }),
    });
    for (const page of pages) {
      files.set(page.path, {
        path: page.path,
        bytes: encoder.encode(page.html),
      });
    }
  } catch (error) {
    if (error instanceof UnpublishablePlaceholderError) {
      throw new BuildError(
        `${error.message}. The catalog needs complete fixtures.`,
      );
    }
    throw error;
  }
  files.set("robots.txt", {
    path: "robots.txt",
    bytes: encoder.encode(robotsTxt("preview", null)),
  });

  const sorted = [...files.values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  await writeOutput(outDir, sorted);
  return { outDir, files: sorted.map((file) => file.path) };
}
