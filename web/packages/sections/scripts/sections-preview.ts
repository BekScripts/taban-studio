/**
 * Writes a static HTML page showing every page of both valid sample site
 * files in every theme, in preview mode, in frames 375px and 1280px wide, for
 * design review, then the full sample again with every section switched to
 * its other layout, so both layouts of every section type are shown. The
 * 1280px frames are drawn at half size. Not a shipped page. A section added
 * to the samples shows up here with nothing else to change.
 *
 * Run by `make sections-preview`, which writes `.preview/sections.html`
 * (gitignored).
 *
 * Usage:
 *   node --import ./scripts/jsx-loader.ts scripts/sections-preview.ts --out <file.html>
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";

import { themes } from "@solise/site-types";
import type { SiteFile, ThemeId } from "@solise/site-types";

import { fakeMediaResolver, fakeVideoResolver } from "../src/fake-media.ts";
import { withOtherLayouts } from "../src/layouts.ts";
import { renderPage } from "../src/index.ts";
import { copyPreviewFonts } from "./preview-fonts.ts";

const { values } = parseArgs({
  options: { out: { type: "string" } },
  strict: true,
});
if (!values.out) {
  console.error(
    "usage: node --import ./scripts/jsx-loader.ts scripts/sections-preview.ts --out <file.html>",
  );
  process.exit(2);
}
const out = values.out;
const resolveFont = await copyPreviewFonts(out);

// The theme preview's order. Any theme added later is shown after these.
const ORDER: readonly string[] = ["clean", "warm", "bold"];
const ids = (Object.keys(themes) as ThemeId[]).sort(
  (a, b) =>
    (ORDER.indexOf(a) + 1 || ORDER.length + 1) -
    (ORDER.indexOf(b) + 1 || ORDER.length + 1),
);
const PHONE = { width: 375, height: 2400 };
const DESKTOP = { width: 1280, height: 1800, scale: 0.5 };

function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

async function load(name: string): Promise<SiteFile> {
  const path = new URL(
    `../../../../contracts/examples/valid/${name}.json`,
    import.meta.url,
  );
  return JSON.parse(await readFile(path, "utf8")) as SiteFile;
}

/** The sample in a theme; its colour overrides only in its own theme. */
function inTheme(site: SiteFile, id: ThemeId): SiteFile {
  return { ...site, theme: site.theme.id === id ? site.theme : { id } };
}

async function frames(site: SiteFile, slug: string): Promise<string> {
  const columns: string[] = [];
  for (const id of ids) {
    const themed = inTheme(site, id);
    const html = await renderPage(themed, slug, {
      mode: "preview",
      resolveMedia: fakeMediaResolver(themed),
      resolveVideo: fakeVideoResolver(themed),
      resolveFont,
    });
    const doc = escape(html);
    columns.push(`<div class="theme">
      <p class="label">${id}${themed.theme.primary_colour ? " (with the sample's colour overrides)" : ""}</p>
      <div class="pair">
        <figure>
          <figcaption>${String(PHONE.width)}px</figcaption>
          <iframe title="${id}, ${String(PHONE.width)}px" width="${String(PHONE.width)}" height="${String(PHONE.height)}" srcdoc="${doc}"></iframe>
        </figure>
        <figure>
          <figcaption>${String(DESKTOP.width)}px, half size</figcaption>
          <div class="scaled" style="width: ${String(DESKTOP.width * DESKTOP.scale)}px; height: ${String(DESKTOP.height * DESKTOP.scale)}px">
            <iframe title="${id}, ${String(DESKTOP.width)}px" width="${String(DESKTOP.width)}" height="${String(DESKTOP.height)}" srcdoc="${doc}"></iframe>
          </div>
        </figure>
      </div>
    </div>`);
  }
  return columns.join("\n");
}

const full = await load("full");
const samples: readonly (readonly [string, SiteFile])[] = [
  ["minimal.json", await load("minimal")],
  ["full.json", full],
  ["full.json, every section in its other layout", withOtherLayouts(full)],
];

/** Each section on the page as `type (layout)`, for the row's caption. */
function layouts(site: SiteFile, slug: string): string {
  const page = site.pages.find((candidate) => candidate.slug === slug);
  return (page?.sections ?? [])
    .map((section) => `${section.type} (${section.layout})`)
    .join(", ");
}

const rows: string[] = [];
for (const [label, site] of samples) {
  for (const page of site.pages) {
    rows.push(`<section class="row">
      <h2>${escape(label)} · /${escape(page.slug)} · ${escape(page.nav_label)}</h2>
      <p class="layouts">${escape(layouts(site, page.slug))}</p>
      <div class="themes">${await frames(site, page.slug)}</div>
    </section>`);
  }
}

const preview = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Solise Digitals sections</title>
<style>
  body { margin: 0; padding: 24px; font: 14px/1.4 system-ui, sans-serif; background: #eef0f3; color: #1d2433; }
  h1 { margin: 0 0 8px; font-size: 22px; }
  h2 { margin: 32px 0 4px; font-size: 16px; }
  .layouts { margin: 0 0 12px; color: #4a5567; }
  .themes { display: flex; gap: 24px; align-items: flex-start; }
  .theme { flex: none; }
  .label { margin: 0 0 6px; font-weight: 700; }
  .pair { display: flex; gap: 12px; align-items: flex-start; }
  figure { margin: 0; }
  figcaption { color: #4a5567; margin-bottom: 4px; }
  iframe { display: block; border: 1px solid #b8c0cc; background: #fff; }
  .scaled { overflow: hidden; }
  .scaled iframe { transform: scale(${String(DESKTOP.scale)}); transform-origin: 0 0; }
</style>
</head>
<body>
<h1>Sections preview</h1>
<p>Every sample page in every theme, in preview mode: placeholders show as "Needs:" badges. Fonts are the real ones, from the fonts folder beside this file. Images are grey stand-ins.</p>
${rows.join("\n")}
</body>
</html>
`;

await mkdir(dirname(out), { recursive: true });
await writeFile(out, preview);
console.log(`wrote ${out}`);
