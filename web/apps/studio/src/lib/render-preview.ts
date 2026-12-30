/**
 * Renders one page of a site file for the preview frame, and the frame's
 * short answers when it can't. Only the frame's route (`src/pages/api/`)
 * imports this: the section library needs the ordinary React, which App
 * Router code doesn't get.
 */
import "server-only";

import { readFileSync } from "node:fs";

import { fontFilePath, renderPage, standInMedia } from "@taban/sections";
import type { FontFile } from "@taban/sections";
import type { SiteFile } from "@taban/site-types";

import { sitePreviewHref } from "./routes.ts";

// The fonts are the package's own files, the same for everyone: kept once
// encoded, never anything from a request.
const inlined = new Map<FontFile, string>();

/**
 * A font file as a `data:` URL. The frame is sandboxed into an origin of its
 * own, so it can't fetch from the app (its requests carry no session, and a
 * font request is a CORS one); inlined, the font asks nothing of anyone.
 */
function inlineFont(file: FontFile): string {
  let address = inlined.get(file);
  if (address === undefined) {
    const base64 = readFileSync(fontFilePath(file)).toString("base64");
    address = `data:font/woff2;base64,${base64}`;
    inlined.set(file, address);
  }
  return address;
}

/**
 * One page of a site file as the preview shows it: placeholders flagged,
 * media as stand-ins, the theme's own fonts, and links to the site's pages
 * going to the team app's page for them, at the same width.
 *
 * @param siteFile A version's site file, as the API returned it: checked and
 *   migrated by the API, never by the team app.
 * @param slug A page of that file.
 */
export async function renderPreviewPage(
  siteFile: SiteFile,
  slug: string,
  site: { readonly id: string; readonly width: number },
): Promise<string> {
  return renderPage(siteFile, slug, {
    mode: "preview",
    ...standInMedia(siteFile),
    resolveFont: inlineFont,
    frame: {
      pageHref: (target) => sitePreviewHref(site.id, target, site.width),
    },
  });
}

/**
 * A short page the frame shows instead of the site: its session ended, the
 * page or version isn't there, or the API couldn't answer. Nothing in it
 * comes from the request or the site.
 */
export function framePage(message: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Preview</title>
<style>body{margin:1.5rem;font:1rem/1.5 system-ui,sans-serif}</style>
</head>
<body>
<p>${message}</p>
</body>
</html>
`;
}
