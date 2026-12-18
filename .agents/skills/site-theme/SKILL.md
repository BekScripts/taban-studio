---
name: site-theme
description: Add or change a theme, or add a theme token. Covers where the tokens and the catalogue live, the contrast pairs every theme must pass, the primary and accent override rules, the CSS custom property naming scheme, regenerating the theme contracts, and the theme preview. Use whenever the task mentions a theme, a colour, a font, a design token, spacing, radius, a CSS custom property, contrast, or contracts/themes.json.
---

# Themes

A theme is a full set of design tokens. They are defined once, in Python, and
everything else is generated from them or tested against them (ADR 0008):

| File | Made by |
| --- | --- |
| `packages/solise-domain/src/solise_domain/themes/tokens.py` | **you**: the token models |
| `packages/solise-domain/src/solise_domain/themes/catalogue.py` | **you**: `THEMES` and `ThemeId` |
| `packages/solise-domain/src/solise_domain/themes/checks.py` | **you**: `CONTRAST_PAIRS` |
| `packages/solise-domain/src/solise_domain/themes/palettes.py` | **you**: `PALETTES`, the derivation rule, the themes each is made for (ADR 0017) |
| `scripts/export_contracts.py` | **you**: `CSS_PROPERTIES` and `DERIVED_PROPERTIES`, the naming table |
| `web/packages/sections/src/theme.ts` | **you**: `themeVariables`, the same naming table in code |
| `contracts/themes.json`, `contracts/theme-tokens.schema.json`, `contracts/theme-override-cases.json`, `contracts/palettes.json` | `make contracts` |
| `docs/reference/themes.md` | `make contracts` |
| `web/packages/site-types/src/generated/themes.ts`, `palettes.ts` | `make contracts` |

**Never edit a generated file.** Change the catalogue, run `make contracts`,
commit both.

## The six themes

| Theme | Feel | Suits | Fonts |
| --- | --- | --- | --- |
| `clean` | Crisp, neutral, light | Trades, practical services | Inter |
| `warm` | Friendly, cream and brick | Home and personal services | Fraunces, Source Sans 3 |
| `bold` | Strong, dark, square | Trades that want impact | Archivo, Inter |
| `soft` | Light, calm, elegant: blush and plum, pill buttons | Beauty and wellness: salons, spas, refined barbers | Cormorant (headings only), Jost |
| `rich` | Warm, deep, dark espresso with gold | Food and hospitality: restaurants, cafes, bakeries | Playfair Display, Figtree |
| `editorial` | Poster-style: newsprint cream, ink, poster red; square, flat colour blocks; oversized condensed headlines with tight leading | Fashion, barbers, tattoo studios, boutiques, bold brands | Anton (headings of 24px or more), Instrument Sans |

A new theme must look different from all of these, not be a recolour: a
different font pairing, shape or depth, judged in the catalog
(`make catalog`) across every section.

**A fine heading face is never set small.** Cormorant has small, fine
letters: it is used for headings only, never body, small or label text, and
no heading set in it is under 20px on a 375px phone. `soft`'s heading sizes
are about a tenth larger than the other themes' for that reason. A test on
each side holds it (`test_a_fine_heading_face_is_never_set_small`, and
"a fine heading face" in the sections tests). Text that is not a heading,
such as a reviewer's name, never uses `font-heading`.

**A display face is kept to large headings.** A theme whose heading face is
for large sizes only (Anton in `editorial`) sets `small_heading_face` to
`body`: then every heading at subheading size (`h3`, `h4`, card titles,
people's names) and every `small-heading` text (the wordmark, footer
titles, initials) is set in the body face, bold (`--font-small-heading`,
`--small-heading-weight`). Every other theme leaves it at `heading`. Use
`small-heading`, never `font-heading`, for heading-voiced text at
subheading size. A test on each side holds it ("a display face kept to
large headings", and the editorial test in `test_palettes.py`).

**Shadows.** `subtle`, `soft`, `glow`, or `flat`: no shadow, the card held by
its border, with a ring in the text colour under the pointer.

## The rules a theme must meet

Every pair in `CONTRAST_PAIRS` passes, by the WCAG 2.x contrast ratio:

| Foreground | On | Minimum |
| --- | --- | --- |
| `text`, `muted_text` | `background`, `surface` | 4.5:1 |
| `primary` | `background`, `surface` | 4.5:1 |
| `on_primary` | `primary` | 4.5:1 |
| `on_accent` | `accent` | 4.5:1 |
| `border` | `background` | 3:1 |

`border` draws card edges and dividers. Form fields draw their border in
`muted_text`, which reaches 3:1 against both section tones in every theme
(a test checks it); `soft`'s `border` is 3.18:1, accepted for cards only.

`test_theme_passes_every_contrast_pair[<id>]` fails, naming the pair, its
ratio and the minimum, if a theme breaks one.

- **Primary is text.** Links, secondary (outline) buttons and focus outlines are drawn in
  it, so it must read on both backgrounds.
- **Accent is a fill.** Only ever under `on_accent`: badges, highlights. Never
  text, never a thin line, never a border. A section that uses it that way is
  a bug, because accent overrides are not checked against the background.
- **Focus outlines** use `--color-primary`. There is no focus token.
- **The primary button is filled in every theme**: `on_primary` on
  `primary`, a pair every theme and every accepted override passes.
  `button_style` only chooses its corners (`solid` or `pill`). There is no
  outline style for the main action.
- A section that puts any other colour on any other background is adding a
  pair: add it to `CONTRAST_PAIRS` first, and every theme must pass it.

## The scrim

Each theme has a `scrim`: the dark veil the `cover` hero draws over its
photograph, with a `colour`, an `opacity` (0.5 or more) and a `text` colour
(ADR 0013). `scrim_contrast` blends the scrim over pure white and pure black,
and `text` must reach 4.5:1 against both;
`test_scrim_text_reads_over_the_lightest_and_darkest_photo[<id>]` fails if
it does not. The scrim's colour, solid, must also reach 4.5:1 against
`text`, because the button on a scrim is lettered in it.

- Pick a near-black tinted towards the theme, an opacity of about 0.6, and
  a near white. Check before writing code:
  `uv run python -c "from solise_domain import THEMES, scrim_contrast as s; print(s(THEMES['warm']))"`.
- Overrides never touch the scrim. It becomes `--color-scrim` (with its
  opacity, as `rgb(r g b / a)`), `--color-on-scrim` and `--color-scrim-solid`.

## Palettes

`theme.palette` draws a theme in one of the twelve palettes (ADR 0017):
three colours (a light tone, a deep colour, an accent) that
`palette_tokens` turns into the nine colour roles and the scrim, by one rule
for light themes and one for dark (`DARK_THEMES`). The theme keeps its
fonts, shapes, spacing and scrim opacity.

- **Each palette lists the themes it is made for.** Contrast is the floor: a
  test checks every listed pair against every contrast pair, the scrim over
  white and black, and the scrim's darkness. Design decides what is listed.
  Validation refuses an unlisted pair and names the themes it is made for.
- **Python derives, the web reads.** `make contracts` writes the resolved
  colours to `contracts/palettes.json`; `baseTokens` in `theme.ts` looks
  them up. Never derive palette colours in TypeScript.
- **To add a palette:** add it to `PALETTES` and `PaletteId` with its mood
  and the themes it suits, run `make contracts`, and run the tests: a listed
  pair that fails a check fails `test_palettes.py`. Look at it in the
  catalog (`/pages/<source>/palette-<id>/`).
- **To add a theme:** decide which palettes are made for it, and add it to
  their `themes`; the derivation already covers light and dark themes.

## Overrides

A site file may override `primary_colour` and `accent_colour`.
`apply_overrides` (Python) and `resolveColours` (TypeScript) replace the
colour, lowercase it, and set its `on_` colour to black or white, whichever
contrasts more (black on a tie). `parse_site_file` rejects a primary under
4.5:1 against the theme's background or surface; the message gives each ratio,
suggests using it as the accent, and names `passing_primary_shade`'s nearest
passing shade. Accent overrides are always accepted. With a palette, the
override applies on top of the palette's colours, and the primary is checked
against the palette's background and surface.

## Add a theme

1. Pick the values. Check the ratios before writing code:
   `uv run python -c "from solise_domain import contrast_ratio as c; print(c('#4a5567', '#f1f4f8'))"`.
2. Add the id to `ThemeId` and a `ThemeTokens` entry to `THEMES` in
   `catalogue.py`. Fictional names only; a theme is named for its feel, not a
   client.
3. `make contracts`. The site file's `theme.id` enum, the TypeScript
   `ThemeId`, the reference page and the parity cases all pick it up.
4. Add the new id to the `toEqual(["bold", "clean", "warm"])` list in
   `web/packages/site-types/src/index.test.ts`, and to `ORDER` in
   `web/packages/sections/scripts/preview.ts` if it should not come last.
5. `make theme-preview`, open `.preview/themes.html`, and look at it.
6. `make check`.

Removing or renaming a theme makes existing site files invalid: that needs a
new `schema_version` and a migration (the `site-schema-change` skill).

## Type and fonts

- **Sizes are fluid.** Each step of `typography.scale`, and
  `layout.section_space`, is a `FluidSize`: its value on a 375px screen and
  on a 1280px one. `themeVariables` writes it as a `clamp()`. Never add a
  breakpoint for type.
- **Check a headline after changing `display`.** `make check-reflow` counts
  the lines of every page's main heading and fails above four at 375px or
  three at 1280px.
- **Body text** stays 16 to 18px with a line height of 1.5 to 1.6, and
  `layout.text_width` caps a line near 68 characters. A test holds these.
- **A font is a token** (`heading_face`, `body_face`): family, file, weight
  range, fallback device font and its four override numbers
  (ADR 0012). The stack must start with the family and then
  `"<Family> Fallback"`; the model rejects one that does not.

### Add a font family

1. It must have an open licence (SIL OFL or similar) and a Latin-subset
   `woff2`: variable, or for a one-weight family its single static file
   (Anton: `@fontsource/anton`, `anton-latin-400-normal.woff2`). Check the size: a theme's files must total under
   about 120 KB, and a theme has two families at most.
2. Add the `@fontsource-variable/<name>` package to `@solise/sections` at an
   exact version (the `frontend-package` skill), and the file to
   `PACKAGE_FILES` in `web/packages/sections/src/fonts.ts`.
3. Add the name to `FontFile` in `tokens.py`, and a `FontFace` in
   `catalogue.py`. Leave the four override numbers at 100, 100, 0, 0 for
   now.
4. `make contracts`, then run the sections tests: "the fallback numbers in
   the catalogue" fails and prints the right numbers. Add the family to
   `PUBLISHED` in `src/fonts.test.ts`, put the numbers in the catalogue, and
   `make contracts` again.
5. Add a row to `docs/reference/licences.md`.
6. `make catalog` and `make check-reflow`, and look at it.

## Add a token

A token is a promise every theme keeps and every section may rely on, so add
one only when a section genuinely needs it, and propose it first.

1. Add the field to the right model in `tokens.py`, with
   `Field(description=...)` and bounds. Whole numbers are `StrictInt`.
2. Give every theme in `catalogue.py` a value.
3. Name its CSS property: `--<group>-<name>`, snake_case to kebab-case, in
   line with the existing ones. Add the row to `CSS_PROPERTIES` in
   `scripts/export_contracts.py` (or `DERIVED_PROPERTIES` for a choice that
   becomes several properties), and the property to `themeVariables`.
4. If it is a colour drawn on another colour, add its pair to
   `CONTRAST_PAIRS`.
5. `make contracts`. The sections test fails until `themeVariables` and the
   generated reference page list the same properties.
6. Use it in the preview if it is visible, and check the preview.
7. If sections already exist, decide whether any should use it.

Removing or renaming a token breaks every section that uses it: search
`web/packages/sections` for its property first.

## Checklist

- [ ] Values chosen; every theme passes every pair in `CONTRAST_PAIRS`
- [ ] New tokens have a description, bounds and a value in every theme
- [ ] CSS name added to both `CSS_PROPERTIES` and `themeVariables`
- [ ] Accent used only as a fill; focus uses primary
- [ ] A new theme defines its scrim, and both scrim tests pass
- [ ] A new theme is listed by the palettes made for it, and every listed pair passes
- [ ] A display face for large sizes only sets `small_heading_face: body`
- [ ] `make contracts` run and its output committed
- [ ] A new font has a licences row, fallback numbers that pass, and fits the budget
- [ ] `make check-reflow` passes after any change to a size or a font
- [ ] `make theme-preview` looked at
- [ ] `make check` and `make docs-build` pass
