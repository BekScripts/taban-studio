/**
 * The build: a site file and a media folder in, a folder of static files
 * out. Validate, render once to learn which media the pages use, prepare
 * that media, render for real, then move the finished folder into place.
 */
import { mkdir, mkdtemp, readdir, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { renderPage, UnpublishablePlaceholderError } from "@solise/sections";
import type { RenderMode } from "@solise/sections";
import type { SiteFile } from "@solise/site-types";

import { BuildError } from "./errors.ts";
import { FAVICON_FILE, FAVICON_HREF, faviconSvg } from "./favicon.ts";
import { prepareMedia, recordMedia, resolvers, writeFiles } from "./media.ts";
import type { OutputFile } from "./media.ts";
import { robotsTxt, sitemapXml } from "./sitemap.ts";
import { validateWithPython } from "./validate.ts";
import type { SiteFileValidator } from "./validate.ts";

export interface BuildOptions {
  /** The site file, as JSON. */
  readonly sitePath: string;
  /** The folder the site file's storage keys are read from. */
  readonly mediaDir: string;
  /** The folder to write. Must be absent or empty, unless `clean`. */
  readonly outDir: string;
  /**
   * `publish` (the default) refuses a placeholder; `preview` shows each as
   * a badge and tells search engines to stay out.
   */
  readonly mode?: RenderMode;
  /** The site's address, such as `https://example.com`. Needed to publish. */
  readonly baseUrl?: string;
  /** The footer's copyright year. Defaults to the current year. */
  readonly year?: number;
  /** Replace a non-empty output folder, once the new one is complete. */
  readonly clean?: boolean;
  /** How the site file is validated. Defaults to Python's parser. */
  readonly validate?: SiteFileValidator;
}

export interface BuildResult {
  /** The output folder, as an absolute path. */
  readonly outDir: string;
  /** Every file written, as a path inside the output folder, sorted. */
  readonly files: readonly string[];
}

/** The base URL without a trailing slash, or null when none was given. */
function checkBaseUrl(
  mode: RenderMode,
  baseUrl: string | undefined,
): string | null {
  if (baseUrl === undefined || baseUrl === "") {
    if (mode === "publish") {
      throw new BuildError(
        "A publish build needs --base-url (the site's address, for sitemap.xml). Use --preview to build without one.",
      );
    }
    return null;
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new BuildError(`--base-url ${JSON.stringify(baseUrl)} is not a URL.`);
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new BuildError(
      `--base-url ${JSON.stringify(baseUrl)} must be an http or https address with no query or fragment.`,
    );
  }
  return url.href.replace(/\/+$/, "");
}

async function isEmptyOrAbsent(folder: string): Promise<boolean> {
  try {
    return (await readdir(folder)).length === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
}

/** A page's file inside the output folder. */
function pageFile(slug: string): string {
  return slug === "" ? "index.html" : `${slug}/index.html`;
}

async function renderAll(
  site: SiteFile,
  context: Omit<Parameters<typeof renderPage>[2], "year"> & { year: number },
): Promise<OutputFile[]> {
  const encoder = new TextEncoder();
  const files: OutputFile[] = [];
  for (const page of site.pages) {
    const html = await renderPage(site, page.slug, context);
    files.push({ path: pageFile(page.slug), bytes: encoder.encode(html) });
  }
  return files;
}

/**
 * Builds a static site.
 *
 * Nothing is written to the output folder until every file is ready: the
 * site is built in a temporary folder beside it and renamed into place, so a
 * failed build leaves the output folder as it was.
 *
 * @throws BuildError for anything the person running the build can fix: an
 *   invalid site file, a placeholder in a publish build, a missing or unsafe
 *   media file, a bad option, or an output folder that is not empty.
 */
export async function buildSite(options: BuildOptions): Promise<BuildResult> {
  const mode = options.mode ?? "publish";
  const outDir = resolve(options.outDir);
  const baseUrl = checkBaseUrl(mode, options.baseUrl);
  const year = options.year ?? new Date().getFullYear();
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new BuildError(
      `--year ${String(options.year)} is not a four-digit year.`,
    );
  }
  if (!options.clean && !(await isEmptyOrAbsent(outDir))) {
    throw new BuildError(
      `The output folder ${outDir} is not empty. Choose another folder, or pass --clean to replace it.`,
    );
  }

  const site = await (options.validate ?? validateWithPython)(
    resolve(options.sitePath),
  );

  let files: OutputFile[];
  try {
    // First pass: which media do the pages draw? In a publish build this is
    // also where a placeholder stops the build, before any image work.
    const recorder = recordMedia(site);
    await renderAll(site, { mode, year, ...recorder });

    const prepared = await prepareMedia(
      site,
      resolve(options.mediaDir),
      recorder.used(),
    );
    const pages = await renderAll(site, {
      mode,
      year,
      faviconHref: FAVICON_HREF,
      ...resolvers(prepared),
    });

    files = [...pages, ...prepared.files];
    const encoder = new TextEncoder();
    files.push({
      path: FAVICON_FILE,
      bytes: encoder.encode(faviconSvg(site)),
    });
    files.push({
      path: "robots.txt",
      bytes: encoder.encode(robotsTxt(mode, baseUrl)),
    });
    if (mode === "publish" && baseUrl !== null) {
      const slugs = site.pages.map((page) => page.slug);
      files.push({
        path: "sitemap.xml",
        bytes: encoder.encode(sitemapXml(baseUrl, slugs)),
      });
    }
  } catch (error) {
    if (error instanceof UnpublishablePlaceholderError) {
      throw new BuildError(
        `${error.message}. Fill it in, or pass --preview to build with placeholders shown.`,
      );
    }
    throw error;
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  await mkdir(dirname(outDir), { recursive: true });
  const staging = await mkdtemp(join(dirname(outDir), `.${basename(outDir)}-`));
  try {
    await writeFiles(staging, files);
    await moveIntoPlace(staging, outDir);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  return { outDir, files: files.map((file) => file.path) };
}

/**
 * Puts the finished folder where the output folder goes. An output folder
 * being replaced (`clean`) is moved aside first and removed only after the
 * new one is in place; if the swap fails it is moved back.
 */
async function moveIntoPlace(staging: string, outDir: string): Promise<void> {
  if (await isEmptyOrAbsent(outDir)) {
    await rmdir(outDir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    await rename(staging, outDir);
    return;
  }
  const old = `${staging}-old`;
  await rename(outDir, old);
  try {
    await rename(staging, outDir);
  } catch (error) {
    await rename(old, outDir);
    throw error;
  }
  await rm(old, { recursive: true, force: true });
}
