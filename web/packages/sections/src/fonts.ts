/**
 * The web fonts: which files a theme needs, where they are on disk, and the
 * `@font-face` rules that load them (ADR 0012).
 *
 * The files are the Latin-subset variable `woff2` files of four open-licence
 * families, shipped as dependencies of this package. Whoever builds a site
 * copies a theme's files into the site's own folder and passes `renderPage`
 * a `resolveFont` that says where they went; nothing is ever requested from
 * another host. Which family a theme uses, and the numbers for its fallback
 * face, are theme tokens (`typography.heading_face`, `body_face`).
 */
import { themes } from "@taban/site-types";
import type { ThemeId, ThemeTokens } from "@taban/site-types";

/** A web font a theme uses: a theme token. */
export type FontFace = ThemeTokens["typography"]["heading_face"];

/** A font file this package ships, by its token name. */
export type FontFile = FontFace["file"];

/** Says where a font file was put: an address a page can load it from. */
export type FontResolver = (file: FontFile) => string;

const PACKAGE_FILES: Readonly<Record<FontFile, string>> = {
  inter: "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  fraunces:
    "@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2",
  "source-sans-3":
    "@fontsource-variable/source-sans-3/files/source-sans-3-latin-wght-normal.woff2",
  archivo: "@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2",
  cormorant:
    "@fontsource-variable/cormorant/files/cormorant-latin-wght-normal.woff2",
  jost: "@fontsource-variable/jost/files/jost-latin-wght-normal.woff2",
  "playfair-display":
    "@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2",
  figtree: "@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  // One weight only, so the package's static file.
  anton: "@fontsource/anton/files/anton-latin-400-normal.woff2",
  "instrument-sans":
    "@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2",
};

/** Every font file this package ships. */
export const FONT_FILES = Object.keys(PACKAGE_FILES) as FontFile[];

/**
 * Where a font file is on disk, for a builder to copy or the team app's
 * preview to read. Looked up when called, from this file's own place, like
 * the stylesheet in `css/build.ts`: `createRequire` comes from
 * `getBuiltinModule` so that a bundler (the team app's) leaves the lookup
 * alone instead of replacing it with a module of its own.
 */
export function fontFilePath(file: FontFile): string {
  const { createRequire } = process.getBuiltinModule("node:module");
  return createRequire(import.meta.url).resolve(PACKAGE_FILES[file]);
}

/** A theme's two faces, the heading's first; one if they are the same. */
function facesOf(themeId: ThemeId): FontFace[] {
  const { heading_face: heading, body_face: body } = themes[themeId].typography;
  return heading.family === body.family ? [heading] : [heading, body];
}

/**
 * The font files a theme's pages load, the heading's first. Never more than
 * two, so a page may preload them all.
 */
export function themeFontFiles(themeId: ThemeId): FontFile[] {
  return facesOf(themeId).map((face) => face.file);
}

const percent = (value: number): string => `${String(value)}%`;

// A path, or a whole woff2 file inlined as base64 (the team app's preview,
// whose sandboxed frame cannot fetch from the app).
const FONT_ADDRESS =
  /^(?:[A-Za-z0-9_./-]+|data:font\/woff2;base64,[A-Za-z0-9+/]+={0,2})$/;

function faceCss(face: FontFace, href: string): string {
  if (!FONT_ADDRESS.test(href)) {
    throw new Error(
      `A font address cannot be written into a stylesheet: ${JSON.stringify(href)}.`,
    );
  }
  return [
    // The real font. `swap` shows the fallback at once and swaps when the
    // file arrives.
    `@font-face{font-family:"${face.family}";font-style:normal;font-display:swap;font-weight:${String(face.weight_min)} ${String(face.weight_max)};src:url(${href}) format("woff2")}`,
    // The fallback: a font the device already has, resized and shifted so
    // its lines take the same room. Nothing moves when the swap happens.
    `@font-face{font-family:"${face.family} Fallback";src:local("${face.fallback_font}");size-adjust:${percent(face.size_adjust)};ascent-override:${percent(face.ascent_override)};descent-override:${percent(face.descent_override)};line-gap-override:${percent(face.line_gap_override)}}`,
  ].join("");
}

/**
 * The `@font-face` rules for the given themes: each family once, with its
 * metric-matched fallback face.
 *
 * @throws Error if the resolver returns an address that is neither a plain
 *   path nor a base64 woff2 `data:` URL.
 */
export function fontCss(
  themeIds: readonly ThemeId[],
  resolveFont: FontResolver,
): string {
  const faces = new Map<string, FontFace>();
  for (const id of themeIds) {
    for (const face of facesOf(id)) faces.set(face.family, face);
  }
  return [...faces.values()]
    .map((face) => faceCss(face, resolveFont(face.file)))
    .join("");
}
