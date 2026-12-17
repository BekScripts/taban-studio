/**
 * Writes a static HTML page showing every theme side by side, for design
 * review: colour swatches with their contrast ratios, the type scale, spacing,
 * a button and a card. Plain HTML and CSS; not a shipped page.
 *
 * Run by `make theme-preview`, which writes `.preview/themes.html` (gitignored).
 *
 * Usage:
 *   node scripts/preview.ts --out <file.html>
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";

import { themeContrast, themes } from "@solise/site-types";
import type { ColourRole, ThemeId } from "@solise/site-types";

import { fontCss } from "../src/fonts.ts";
import { themeVariables } from "../src/theme.ts";
import { copyPreviewFonts } from "./preview-fonts.ts";

const { values } = parseArgs({
  options: { out: { type: "string" } },
  strict: true,
});
if (!values.out) {
  console.error("usage: node scripts/preview.ts --out <file.html>");
  process.exit(2);
}
const out = values.out;
const resolveFont = await copyPreviewFonts(out);

const ROLES: readonly ColourRole[] = [
  "background",
  "surface",
  "text",
  "muted_text",
  "border",
  "primary",
  "on_primary",
  "accent",
  "on_accent",
];
// The brief's order. Any theme added later is shown after these.
const ORDER: readonly string[] = ["clean", "warm", "bold", "soft", "rich"];
const ids = (Object.keys(themes) as ThemeId[]).sort(
  (a, b) =>
    (ORDER.indexOf(a) + 1 || ORDER.length + 1) -
    (ORDER.indexOf(b) + 1 || ORDER.length + 1),
);

const STEPS = [
  "display",
  "heading",
  "subheading",
  "lead",
  "body",
  "small",
] as const;

function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function contrastRows(id: ThemeId): string {
  return themeContrast[id]
    .map((check) => {
      const passes = check.ratio >= check.minimum;
      const fg = `var(--color-${check.foreground.replaceAll("_", "-")})`;
      const bg = `var(--color-${check.background.replaceAll("_", "-")})`;
      return `<tr>
          <td><span class="pair" style="color: ${fg}; background: ${bg}; border-color: ${fg}">Aa</span></td>
          <td>${check.foreground} on ${check.background}</td>
          <td class="${passes ? "pass" : "fail"}">${check.ratio.toFixed(2)}:1</td>
          <td>${String(check.minimum)}:1</td>
        </tr>`;
    })
    .join("\n");
}

function column(id: ThemeId): string {
  const tokens = themes[id];
  const style = Object.entries(themeVariables(id))
    .map(([name, value]) => `${name}: ${value}`)
    .join("; ");
  const swatches = ROLES.map(
    (role) => `<figure class="swatch">
        <span style="background: ${tokens.colours[role]}"></span>
        <figcaption>${role}<br><code>${tokens.colours[role]}</code></figcaption>
      </figure>`,
  ).join("\n");
  const scale = STEPS.map(
    (step) =>
      `<p class="step" style="font-size: var(--text-${step})">${step} <small>${String(tokens.typography.scale[step].at_phone)} to ${String(tokens.typography.scale[step].at_desktop)}rem</small></p>`,
  ).join("\n");
  const space = tokens.space
    .map(
      (value, index) =>
        `<div class="space"><span class="track"><span style="width: var(--space-${String(index + 1)})"></span></span>--space-${String(index + 1)} · ${String(value)}rem</div>`,
    )
    .join("\n");
  return `<section class="theme" style="${escape(style)}">
    <div class="inner">
      <h2>${id}</h2>
      <p class="muted">${tokens.shape.button_style} buttons · shadow ${tokens.shape.shadow} · weight ${String(tokens.typography.heading_weight)}</p>
      <h3>Colours</h3>
      <div class="swatches">${swatches}</div>
      <h3>Contrast</h3>
      <table>${contrastRows(id)}</table>
      <h3>Type scale</h3>
      ${scale}
      <h3>Spacing</h3>
      ${space}
      <h3>Button and card</h3>
      <p><a class="button" href="#">Request a quote</a></p>
      <article class="card">
        <span class="badge">Same-day</span>
        <h4>Drain cleaning</h4>
        <p>Blocked sinks and showers cleared, with a fixed price agreed first.</p>
        <p class="muted">Fictional business, sample copy.</p>
        <a href="#">See prices</a>
      </article>
    </div>
  </section>`;
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Solise Digitals themes</title>
<style>${fontCss(Object.keys(themes) as ThemeId[], resolveFont)}</style>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; display: grid; grid-template-columns: repeat(3, 1fr); }
  .theme {
    background: var(--color-background); color: var(--color-text);
    font-family: var(--font-body); font-size: var(--text-body);
    line-height: var(--line-height-body);
  }
  .inner { max-width: var(--content-width); padding: var(--space-6) var(--space-5); }
  h2, h3, h4 {
    font-family: var(--font-heading); font-weight: var(--font-heading-weight);
    line-height: var(--line-height-heading); margin: var(--space-6) 0 var(--space-3);
  }
  h2 { font-size: var(--text-display); margin-top: 0; }
  h3 { font-size: var(--text-subheading); }
  h4 { font-size: var(--text-lead); margin-top: var(--space-3); }
  .muted, small { color: var(--color-muted-text); font-size: var(--text-small); }
  a { color: var(--color-primary); }
  a:focus-visible { outline: 3px solid var(--color-primary); outline-offset: 2px; }
  .swatches { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-3); }
  .swatch { margin: 0; font-size: var(--text-small); }
  .swatch span {
    display: block; height: 3rem; border: 1px solid var(--color-border);
    border-radius: var(--radius-small);
  }
  table { border-collapse: collapse; font-size: var(--text-small); width: 100%; }
  td { padding: var(--space-1) var(--space-2); border-bottom: 1px solid var(--color-border); }
  .pair { display: inline-block; padding: 0 var(--space-2); border: 1px solid; font-weight: 700; }
  .pass { font-weight: 700; }
  .fail { font-weight: 700; text-decoration: underline wavy; }
  .step { margin: var(--space-2) 0; line-height: var(--line-height-heading); }
  .space { display: flex; align-items: center; gap: var(--space-3); font-size: var(--text-small); }
  .track { display: inline-block; width: 5rem; }
  .track span { display: block; height: 1rem; background: var(--color-primary); }
  .button {
    display: inline-block; padding: var(--space-3) var(--space-5); text-decoration: none;
    background: var(--button-background); color: var(--button-text);
    border: 2px solid var(--button-border); border-radius: var(--button-radius);
    font-weight: 700;
  }
  .card {
    background: var(--color-surface); border: 1px solid var(--color-border);
    border-radius: var(--radius-large); box-shadow: var(--shadow-card);
    padding: var(--space-5);
  }
  .badge {
    display: inline-block; background: var(--color-accent); color: var(--color-on-accent);
    border-radius: var(--radius-small); padding: 0 var(--space-2); font-size: var(--text-small);
    font-weight: 700;
  }
</style>
</head>
<body>
${ids.map(column).join("\n")}
</body>
</html>
`;

await mkdir(dirname(out), { recursive: true });
await writeFile(out, page);
console.log(`wrote ${out}`);
