/**
 * The booking embed's frame before the visitor asks for the calendar: a
 * small document of its own, given to the frame as `srcdoc`, so the frame
 * has no `src` and the page asks the booking provider for nothing (ADR 0016).
 *
 * The panel holds one primary button, "Show the booking calendar": a plain
 * link to the booking page with `target="_self"`, which loads the provider's
 * calendar into this same frame, at the same size, when the visitor follows
 * it. No script: a frame with no `src` loads nothing, and a link navigates
 * only when it is followed, in every browser.
 *
 * Nothing from the site file is written here but the booking address (in
 * an attribute, escaped) and its host name (escaped). The theme's custom
 * properties come from `themeCss`, which checks every value, and its font
 * faces from `fontCss`; the frame shares the page's address, so the fonts
 * come from the site's own folder and the browser's cache.
 */
import type { SiteFile } from "@solise/site-types";

import type { FontResolver } from "./fonts.ts";
import { fontCss } from "./fonts.ts";
import { themeCss } from "./theme.ts";
import type { Tone } from "./tones.ts";

/** The words on the panel's button. */
export const SHOW_CALENDAR = "Show the booking calendar";

/** Text made safe for HTML, in an element or in a quoted attribute. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * The panel's own styles: the theme's properties, then a centred column on
 * the given tone, and a button drawn like the library's primary button,
 * tap-sized, with the focus outline every link has.
 */
function panelCss(site: SiteFile, tone: Tone, fonts: string): string {
  const fill = tone === "background" ? "--color-background" : "--color-surface";
  return [
    fonts,
    themeCss(":root", site.theme.id, site.theme),
    "html,body{height:100%;margin:0}",
    `body{box-sizing:border-box;display:flex;align-items:center;justify-content:center;padding:1.5rem;background:var(${fill});color:var(--color-text);font-family:var(--font-body);font-size:var(--text-body);line-height:var(--line-height-body);text-align:center}`,
    "main{display:flex;flex-direction:column;align-items:center;gap:var(--space-4);max-width:28rem}",
    "p{margin:0}",
    ".note{font-size:var(--text-small);color:var(--color-muted-text)}",
    ".button{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:2.75rem;min-width:2.75rem;padding:.5rem var(--space-5);border:1px solid var(--button-border);border-radius:var(--button-radius);background:var(--button-background);color:var(--button-text);text-decoration:none}",
    ".button:focus-visible{outline:3px solid var(--color-primary);outline-offset:2px}",
  ].join("");
}

/**
 * The frame's `srcdoc`: a whole document with the panel.
 *
 * @param site - The site, for its theme.
 * @param url - The business's booking page.
 * @param tone - The tone the frame's panel is drawn on: the section's other
 *   tone, like a card.
 * @param resolveFont - Where the site's font files are, when it has them.
 */
export function bookingPanelDocument(
  site: SiteFile,
  url: string,
  tone: Tone,
  resolveFont: FontResolver | undefined,
): string {
  const fonts =
    resolveFont === undefined ? "" : fontCss([site.theme.id], resolveFont);
  const host = new URL(url).hostname;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${panelCss(site, tone, fonts)}</style></head><body><main>`,
    `<p>The booking calendar comes from ${escapeHtml(host)}. It loads here when you ask for it.</p>`,
    `<a class="button" href="${escapeHtml(url)}" target="_self">${SHOW_CALENDAR}</a>`,
    "</main></body></html>",
  ].join("");
}
