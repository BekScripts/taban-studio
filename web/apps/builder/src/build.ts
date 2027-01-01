/**
 * The build: a site file and a media folder in, a folder of static files
 * out. Validate, render once to learn which media the pages use, prepare
 * that media, render for real, check every link the pages hold, then move
 * the finished folder into place.
 */
import { resolve } from "node:path";

import {
  UnpublishablePlaceholderError,
  renderPage,
  themeFontFiles,
} from "@taban/sections";
import type { RenderMode } from "@taban/sections";
import type { SiteFile } from "@taban/site-types";

import { hasPunycodeLabel } from "./address.ts";
import { BuildError } from "./errors.ts";
import type { BuildReason } from "./errors.ts";
import { FAVICON_FILE, FAVICON_HREF, faviconSvg } from "./favicon.ts";
import { prepareFonts } from "./fonts.ts";
import { HEADERS_FILE, PREVIEW_LINK_HEADERS } from "./headers.ts";
import { checkLinks } from "./links.ts";
import { prepareMedia, recordMedia, resolvers } from "./media.ts";
import type { OutputFile, StandIn } from "./media.ts";
import { isEmptyOrAbsent, writeOutput } from "./output.ts";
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
  /**
   * The site's address, such as `https://example.com`. Needed to publish,
   * where it must be exactly an `https://` origin: every address the build
   * writes starts at the site's root, so it can't have a path.
   */
  readonly baseUrl?: string;
  /** The footer's copyright year. Defaults to the current year. */
  readonly year?: number;
  /** Replace a non-empty output folder, once the new one is complete. */
  readonly clean?: boolean;
  /**
   * In a preview build, draw a stand-in for each media file that is not in
   * the media folder, instead of stopping. Refused in a publish build.
   */
  readonly standIns?: boolean;
  /**
   * In a preview build, build for a link a client opens: every page carries
   * the "Preview by Taban Digital" banner and the robots meta tag, and the
   * folder holds a `_headers` file. Refused in a publish build.
   */
  readonly previewLink?: boolean;
  /** How the site file is validated. Defaults to Python's parser. */
  readonly validate?: SiteFileValidator;
}

export interface BuildResult {
  /** The output folder, as an absolute path. */
  readonly outDir: string;
  /** Every file written, as a path inside the output folder, sorted. */
  readonly files: readonly string[];
  /** Each media file drawn as a stand-in, in order of first use. */
  readonly standIns: readonly StandIn[];
  /**
   * In a preview, each broken link (`link.broken`), which would refuse a
   * publish build. Always empty in a publish build, which they refuse.
   */
  readonly notes: readonly BuildReason[];
}

/**
 * Whether the text is exactly an `https://` origin, with or without one
 * closing slash, and its host has no `xn--` label. `renderPage` keeps the
 * same rule for its `siteUrl`, except that it allows those names.
 */
function isHttpsOrigin(baseUrl: string): boolean {
  // First, because URL's answer on these names depends on the Node version.
  if (hasPunycodeLabel(baseUrl)) return false;
  if (!URL.canParse(baseUrl)) return false;
  const { protocol, origin } = new URL(baseUrl);
  return (
    protocol === "https:" && (baseUrl === origin || baseUrl === `${origin}/`)
  );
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
        { code: "arguments" },
      );
    }
    return null;
  }
  if (mode === "publish" && !isHttpsOrigin(baseUrl)) {
    // Never quoted: it could hold a password.
    throw new BuildError(
      "--base-url must be exactly an https:// address and its host to publish, such as https://example.com: no path, query, fragment, user name or password, and no international (xn--) name.",
      { code: "arguments" },
    );
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new BuildError(
      `--base-url ${JSON.stringify(baseUrl)} is not a URL.`,
      { code: "arguments" },
    );
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new BuildError(
      `--base-url ${JSON.stringify(baseUrl)} must be an http or https address with no query or fragment.`,
      { code: "arguments" },
    );
  }
  return url.href.replace(/\/+$/, "");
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
 *   invalid site file, a placeholder or a broken link in a publish build, a
 *   missing or unsafe media file, a bad option, or an output folder that is
 *   not empty. A broken link's error message only counts them: each one,
 *   quoting the address, is in the error's reasons.
 */
export async function buildSite(options: BuildOptions): Promise<BuildResult> {
  const mode = options.mode ?? "publish";
  const outDir = resolve(options.outDir);
  const baseUrl = checkBaseUrl(mode, options.baseUrl);
  const year = options.year ?? new Date().getFullYear();
  const standIns = options.standIns ?? false;
  if (standIns && mode !== "preview") {
    throw new BuildError(
      "Stand-ins are for preview builds only: a published site never shows one.",
      { code: "arguments" },
    );
  }
  const previewLink = options.previewLink ?? false;
  if (previewLink && mode !== "preview") {
    throw new BuildError(
      "A preview link is for preview builds only: a published site never carries its banner or its headers.",
      { code: "arguments" },
    );
  }
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new BuildError(
      `--year ${String(options.year)} is not a four-digit year.`,
      { code: "arguments" },
    );
  }
  if (!options.clean && !(await isEmptyOrAbsent(outDir))) {
    throw new BuildError(
      `The output folder ${outDir} is not empty. Choose another folder, or pass --clean to replace it.`,
      { code: "arguments" },
    );
  }

  const site = await (options.validate ?? validateWithPython)(
    resolve(options.sitePath),
  );

  // Only a published page names the site's address and describes the
  // business to search engines. Both passes ask for the same, so the first
  // also finds a link-preview image that no section draws.
  const published =
    mode === "publish" && baseUrl !== null
      ? { structuredData: true, siteUrl: baseUrl }
      : {};

  const linked = previewLink ? { previewLink: true } : {};

  let files: OutputFile[];
  let prepared: Awaited<ReturnType<typeof prepareMedia>>;
  try {
    // First pass: which media do the pages draw? In a publish build this is
    // also where a placeholder stops the build, before any image work.
    const recorder = recordMedia(site);
    await renderAll(site, {
      mode,
      year,
      ...published,
      ...linked,
      ...recorder,
    });

    const fonts = await prepareFonts(themeFontFiles(site.theme.id));

    prepared = await prepareMedia(
      site,
      resolve(options.mediaDir),
      recorder.used(),
      { standIns },
    );
    const pages = await renderAll(site, {
      mode,
      year,
      ...published,
      ...linked,
      faviconHref: FAVICON_HREF,
      resolveFont: fonts.resolveFont,
      ...resolvers(prepared),
    });

    files = [...pages, ...prepared.files, ...fonts.files];
    const encoder = new TextEncoder();
    files.push({
      path: FAVICON_FILE,
      bytes: encoder.encode(faviconSvg(site)),
    });
    files.push({
      path: "robots.txt",
      bytes: encoder.encode(robotsTxt(mode, baseUrl)),
    });
    if (previewLink) {
      files.push({
        path: HEADERS_FILE,
        bytes: encoder.encode(PREVIEW_LINK_HEADERS),
      });
    }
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
        { code: "placeholder", location: error.location },
      );
    }
    throw error;
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const broken = checkLinks(files, { site, mode, baseUrl });
  if (mode === "publish" && broken.length > 0) {
    const count =
      broken.length === 1
        ? "1 broken link"
        : `${String(broken.length)} broken links`;
    throw new BuildError(
      `Cannot publish: ${count} on the pages; the build report lists each. Fix them, or pass --preview to build with them listed as notes.`,
      broken,
    );
  }

  await writeOutput(outDir, files);
  return {
    outDir,
    files: files.map((file) => file.path),
    standIns: prepared.standIns,
    notes: mode === "preview" ? broken : [],
  };
}
