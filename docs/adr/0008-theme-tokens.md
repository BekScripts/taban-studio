# 0008. Theme tokens

- Status: Accepted
- Date: 2026-12-06

## Context

One site file can be drawn in different themes, and switching theme in front
of a client is the main thing the team demonstrates. Every section built in
task 1.3 takes its colours, fonts, sizes, spacing and shapes from the theme
alone, so the set of tokens is the design vocabulary of the whole section
library and is expensive to change later.

Themes also carry an accessibility promise: every text and border colour a
section uses must be readable (WCAG AA). A client's brand colour arrives as an
override in the site file (ADR 0007), so the promise has to hold for colours
nobody on the team chose.

The site file is defined in Python and exported to TypeScript as a contract
(ADRs 0003, 0005 and 0007). Themes are read on both sides: Python validates
overrides when it reads a site file, and the web side draws the page.

## Decision

We will define theme tokens and the theme catalogue in Python, in
`solise-domain`, and export them as contracts, the same way as the site file:

- **Tokens:** nine colour roles; heading and body font stacks, a heading
  weight, body and heading line heights, and a six-step type scale; a
  seven-step spacing scale; two corner radii, a button style and a shadow; and
  a content width. Every theme defines every token.
- **Contracts:** `make contracts` writes `contracts/themes.json` (each theme's
  tokens and measured contrast), `contracts/theme-tokens.schema.json`, a
  fixture of override cases with the colours Python resolves them to, the
  `docs/reference/themes.md` page and a generated `themes.ts` in
  `@solise/site-types`. `check-contracts` fails when any is stale.
- **CSS custom properties on the web side.** `themeVariables` in
  `@solise/sections` turns a theme, with overrides, into one documented set of
  properties (`--color-primary`, `--space-3`, `--button-radius` …). Sections
  use those and nothing else. Values are final strings, not `var()` chains, so
  an override reaches the derived button properties too.
- **System fonts for now.** Font stacks only, no web fonts, to protect the
  performance budget. A theme can still choose a serif or sans stack.
- **Contrast is enforced twice.** At definition time, a test checks every
  theme against every pair a section uses: text and muted text on background
  and surface, primary on background and surface, `on_primary` on primary and
  `on_accent` on accent at 4.5:1, and border on background at 3:1. On
  overrides, `parse_site_file` rejects a primary colour under 4.5:1 against the
  theme's background or surface, giving the ratios, suggesting it as the
  accent instead, and naming the nearest passing shade of the same hue.
- **Accent is fill-only.** It is never used for text or a thin line, always
  with `on_accent` on top. Black or white on any colour reaches 4.5:1, so an
  accent override is never rejected, and common brand ambers stay usable.
- **Focus outlines use the primary colour.** There is no focus token; primary
  already passes 4.5:1 against both backgrounds.

The web side recomputes only the black-or-white `on_` choice for an override,
with the same formula; a parity test checks it against Python's output for
every case in the fixture.

## Alternatives considered

- **Tokens defined in TypeScript.** Natural for the code that draws the page,
  but Python must validate overrides when it reads a site file, so the
  catalogue would have to be exported the other way, against the direction of
  every other contract (ADR 0003).
- **Tailwind configuration as the token source.** Couples the token set to one
  framework before task 1.3 has chosen how sections are styled, and a
  Tailwind config is not something Python can read.
- **CSS-in-JS theme objects.** A runtime dependency in every published site,
  for what plain custom properties do with no JavaScript at all.
- **Web fonts.** More character per theme, but a font download on every site,
  and licensing and hosting decisions nobody needs yet. Revisit with a
  performance budget in hand.
- **Rejecting an override only when its best `on_` colour fails.** This was
  the first proposal. Black or white on any colour reaches at least 4.58:1, so
  that rule could never reject anything.
- **Checking accent against the background too.** It would reject common brand
  colours such as `#f2a900` (2.01:1 on white) that are perfectly usable as
  fills.

## Consequences

- One vocabulary for every section, and a theme is just data: adding one is
  a catalogue entry plus `make contracts`, with no section code.
- Every theme is accessible by construction, and so is every accepted site
  file, for the pairs listed. A section that puts a colour on a background
  outside those pairs is a bug, and the `site-theme` skill says so.
- Adding a token touches every theme, the CSS naming table, `themeVariables`
  and its test, and possibly every section. That cost is deliberate: tokens
  should be few.
- A client whose brand colour is light (on a light theme) or dark (on a dark
  theme) cannot use it as the primary as-is. They get a nearby shade or use it
  as the accent.
- Two implementations of the black-or-white choice exist, kept equal by a
  parity test rather than by sharing code.
