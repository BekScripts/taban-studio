/**
 * The default site icon, until the site file has a field for the client's
 * own logo: a rounded square in the theme's primary colour holding the first
 * letter of the business name in the on-primary colour.
 */
import { resolveColours } from "@solise/sections";
import type { SiteFile } from "@solise/site-types";

/** The icon's path inside the output folder, and its address on the site. */
export const FAVICON_FILE = "favicon.svg";
export const FAVICON_HREF = `/${FAVICON_FILE}`;

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * The first letter or digit of the business name, in upper case; an empty
 * string for a name with neither, which leaves the square plain.
 */
export function faviconLetter(name: string): string {
  const first = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? "";
  return first.toLocaleUpperCase("en");
}

/**
 * The icon as SVG text. The colours are the theme's resolved primary and
 * on-primary, so a site's primary colour override carries through. The same
 * site file always gives the same bytes.
 */
export function faviconSvg(site: SiteFile): string {
  const { primary, on_primary: onPrimary } = resolveColours(
    site.theme.id,
    site.theme,
  );
  const letter = escapeXml(faviconLetter(site.business.name));
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    `<rect width="64" height="64" rx="12" fill="${primary}"/>`,
    `<text x="32" y="33" fill="${onPrimary}" font-family="system-ui, -apple-system, 'Segoe UI', Arial, sans-serif" font-size="40" font-weight="700" text-anchor="middle" dominant-baseline="central">${letter}</text>`,
    "</svg>",
    "",
  ].join("\n");
}
