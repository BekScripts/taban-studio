/**
 * The two files that tell search engines what a site holds: `sitemap.xml`
 * and `robots.txt`. Neither carries a date, so a rebuild changes nothing.
 */
import { pageHref } from "@solise/sections";
import type { RenderMode } from "@solise/sections";

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * A sitemap listing every page under the base URL, in the site file's order.
 *
 * @param baseUrl The site's address without a trailing slash.
 * @param slugs Each page's slug; empty for the home page.
 */
export function sitemapXml(baseUrl: string, slugs: readonly string[]): string {
  const urls = slugs.map(
    (slug) => `  <url><loc>${escapeXml(baseUrl + pageHref(slug))}</loc></url>`,
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/**
 * `robots.txt`. A published site allows everything and names its sitemap; a
 * preview build tells every crawler to stay out.
 */
export function robotsTxt(mode: RenderMode, baseUrl: string | null): string {
  if (mode === "preview" || baseUrl === null) {
    return "User-agent: *\nDisallow: /\n";
  }
  return `User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`;
}
