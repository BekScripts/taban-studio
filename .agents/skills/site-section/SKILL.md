---
name: site-section
description: Add or change a section type, a section layout, the page shell, or a shared building block in @solise/sections. Covers the design rules every section must keep (static HTML, theme tokens only, escaped text, images through the resolver, placeholders, accessibility), the building blocks, the heading rule, text over images, how to test a section and how to add it to the preview. Use whenever the task mentions a section, a layout, the header, footer or navigation, a component in web/packages/sections, renderPage, or the sections preview.
---

# Sections

Every client site is `@solise/sections` rendering a site file. `renderPage`
turns one page into a static HTML document (ADR 0010):

```ts
const html = await renderPage(site, "", {
  mode: "publish", // or "preview"
  resolveMedia, // media id → { src, width, height, alt }
});
```

| File | Holds |
| --- | --- |
| `src/render.tsx` | `renderPage`: renders the document, then builds its CSS |
| `src/sections.tsx` | `PageSections`: the page's visible sections, which one is first, and each type's component |
| `src/sections/` | one component per section type, `<type>.tsx` |
| `src/blocks/` | the building blocks below |
| `src/shell/` | the document, header, primary action and footer |
| `src/css/styles.css` | the only stylesheet: Tailwind mapped onto the theme's properties |
| `src/css/build.ts` | the only module that calls Tailwind |
| `src/fill.tsx`, `src/placeholders.ts` | placeholder display and the publish guard |
| `src/format.ts` | phone numbers, opening hours, page links |
| `src/media.ts` | the still image for a media id (a video shows its poster) |
| `src/layouts.ts` | each type's two layouts, and `withOtherLayouts` for tests and the preview |
| `scripts/sections-preview.ts` | `make sections-preview` |

## Add a section type or a layout

1. **Schema first.** The type and its two layouts are declared in the site
   file models, through the `site-schema-change` skill, and appear in
   `valid/full.json`. A component never invents a field.
2. **The component.** `src/sections/<type>.tsx`, one function per section
   type that switches on `section.layout`. Build it from the building blocks.
   Add it to the switch in `src/sections.tsx`, in place of the stub, and its
   name to `sectionNames` in `src/index.ts`. A new layout also goes in
   `LAYOUTS` in `src/layouts.ts`; a test holds that table to the schema.
3. **Test it** (below), and look at it in the preview at both widths and in
   every theme.

## The rules every section keeps

These are fixed. If a design cannot meet one, stop and ask.

- **Static HTML, no client JavaScript.** Nothing is hydrated. Interaction is
  HTML and CSS only: `<details>` for menus and FAQs, CSS scroll snap for a
  carousel. Never a `<script>`, an event handler or a hook that needs a
  browser.
- **Theme tokens only.** Style with the utilities in `styles.css`, which
  point at `themeVariables()`'s properties: `bg-surface`, `text-muted-text`,
  `p-3` to `p-7` (`--space-1` to `--space-7`), `text-small` to
  `text-display`, `rounded-small`, `rounded-large`, `rounded-button`,
  `shadow-card`, `max-w-content`, `font-heading`. Tailwind's default theme is
  not loaded, so `text-lg`, `p-8` or `bg-red-500` build nothing, and a test
  fails on them. Never write a hex colour, a `style` attribute or an
  arbitrary value (`p-[13px]`). The only fixed sizes are `min-h-tap` and
  `min-w-tap` (44px) and the `md:` breakpoint.

  Not every Tailwind utility builds without its default theme. Bare numbers
  and fractions do: `grid-cols-2`, `col-span-2`, `w-2/3`, `aspect-2/1`,
  `z-10`. Named ones from the default theme do not: `aspect-video`, `lg:`.
  `inset-0` and `p-0` work because `--spacing-0` is defined. An opacity
  modifier (`bg-background/90`) builds the colour without its opacity, so
  never use one. `grid-cols-label` (labels as wide as the longest, values
  beside them) is a plain utility in `styles.css`, like `shadow-card`. The
  page test fails on any class that builds nothing.
- **Accent is a fill.** Only `bg-accent` under `text-on-accent`: never text,
  a border or a thin line (the `site-theme` skill).
- **Text is escaped.** Site file text reaches the page only as React
  children or attributes. `dangerouslySetInnerHTML` is banned by ESLint and
  by a test.
- **Images through the resolver.** Use `Image` with a media id; never build
  a URL. Every image has width, height and alt, and loads lazily. The one
  exception is the hero's picture when the hero is the first visible
  section: it is the page's largest first-screen element, so it passes
  `priority` and loads eagerly with `fetchpriority="high"`. No other image
  sets `priority`, and a test checks the page has at most one. A video
  shows its poster image (`stillImageId` in `src/media.ts`); playback is not
  rendered.
- **Item images all or none.** In a layout of side-by-side cards (the
  services `grid`), item images show only when every item has one.
  Otherwise every card is text only, so a card without a picture is never
  stretched to the height of one with a picture and left mostly empty. A
  section test covers the mixed case.
- **Placeholders.** Any `Fillable` value goes through `Text`, `Heading` or
  `Fill`. In preview a placeholder shows as a "Needs: …" badge; in publish it
  throws `UnpublishablePlaceholderError` with its location. Never hide a
  placeholder, and never substitute a plausible guess.
- **Hidden sections render nothing.** `PageSections` already skips them.
- **Accessible, mobile first.** Landmarks, headings in order, every link and
  control `min-h-tap min-w-tap` (at least 44px tall and 44px wide, so a
  short label such as "Yelp" is still easy to tap), visible focus (the base styles draw it in
  `--color-primary`), and text that reflows at 320px. Style the phone layout
  first and add `md:` for wider screens.

### The heading rule

**The first visible section's heading is the page's `h1`; every other
section's heading is an `h2`.** A section never picks a level: `Heading`
takes it from where the section sits, and `sub` headings go one level down.
So a page always has exactly one `h1`, even when its first section is
hidden. A section whose heading is optional and absent still gets one, for
screen readers only (`visuallyHidden`).

### Text over an image

axe-core runs in jsdom, which has no layout, so it **cannot check contrast
for text drawn over an image**. That is checked by arithmetic instead.

**Text over a picture always sits on a panel from `Backdrop`, never on the
picture itself.** Each panel in `PANELS` (`src/blocks/backdrop.tsx`) names
its fill, its opacity, and every colour drawn on it with the contrast it
needs. `src/blocks/backdrop.test.ts` blends the fill at its opacity over a
pure white and a pure black pixel, the two extremes a picture can show, and
checks every colour on the panel against both results. It runs for every
theme as designed and for every accepted colour override in
`contracts/theme-override-cases.json`, and fails below the minimum. A
render test checks that a backdrop's frame holds only the picture and the
panel, and that the panel uses its spec's classes.

The panels in use, all solid:

| Panel | Fill | Opacity | Colours on it (minimum) | Used by |
| --- | --- | --- | --- | --- |
| `background` | `background` | 1 | `text`, `muted_text`, `primary` (4.5) | hero `centered`, from `md:` up |
| `surface` | `surface` | 1 | `text`, `muted_text`, `primary` (4.5) | cta band `inset` with an image |
| `primary` | `primary` | 1 | `on_primary` (4.5) | cta band `full_width` with an image |

**Why no translucent dark overlay.** A dark overlay needs light text, and no
theme colour is light in every theme: `bold` is a dark theme, where `text`
is light and `on_primary` is dark. White text would be a hard-coded colour.
An outline button (`bold`) also draws primary-coloured text straight onto
whatever is behind it. A solid panel in a theme colour reuses pairs every
theme already passes. For reference, the arithmetic says a black overlay
needs at least 54% opacity before white text reaches 4.5:1 over a white
pixel. If a design needs a translucent panel, add it to `PANELS` with its
opacity, and the test decides.

## Building blocks

Internal to the package (`src/blocks/index.ts`); they work only inside
`renderPage`. Add a block only when two sections need it.

| Block | Props | Does |
| --- | --- | --- |
| `Section` | `section`, `tone?` (`background`, `surface`, `primary`), `bleed?`, `children` | `<section>` labelled by its heading; spacing, content width and colour. `primary` sets `on_primary` text. `bleed` leaves spacing and width to a child that fills the section edge to edge |
| `Heading` | `text`, `id?`, `sub?`, `visuallyHidden?` | level from the section's position (the heading rule) |
| `Text` | `value`, `tone?` (`body`, `lead`, `muted`), `as?` | escaped text, or the placeholder badge |
| `Button` | `href`, `children`, `variant?` (`primary`, `secondary`, `inverse`) | a link drawn with the theme's `--button-*` properties. `inverse` is for a primary-colour background: an `on_primary` fill, primary text, and an `on_primary` focus outline |
| `Image` | `mediaId`, `priority?`, `fit?` (`natural`, `cover`), `sizes?`, `className?` | an image through `resolveMedia`, lazy unless `priority`. `cover` fills the frame behind its content |
| `Backdrop` | `mediaId`, `panel`, `belowOnPhones?`, `priority?`, `frameClassName?`, `panelClassName?`, `children` | content over a picture, on a solid panel from `PANELS`. `belowOnPhones` puts the picture under the content on phones. Hero and cta band |
| `OpeningHoursList` | `hours` | Monday to Sunday as a two-column list, one line per period, then the note. Footer and service area and hours |
| `ServiceAreaList` | `areas` | the service areas, in order. Footer and service area and hours |
| `VisuallyHidden` | `children` | screen-reader-only text |
| `Fill` | `value`, `children(value)` | for a fillable value that goes into an attribute, such as a `tel:` link |

The shell's `PrimaryAction` (`src/shell/primary-action.tsx`) is the site's
main call to action. The header, the hero and the cta band all show it, so
they always go to the same place; it takes the button `variant`.

## Test it

Tests live beside the code, as `*.test.ts` or `*.test.tsx`.

- **Page checks run for you.** `src/render.test.ts` and `src/a11y.test.ts`
  render every page of both valid samples in every theme, in both modes
  where possible, and the full sample again with every section in its
  other layout (`withOtherLayouts`). They check one `h1` and heading order,
  landmarks, no hex colour or arbitrary value, every class inside the theme
  tokens, tap targets, no script, and no axe-core violations. A new section
  in `valid/full.json` is covered in both layouts by adding it there.
- **Section behaviour** goes in `src/sections/sections.test.ts`, which
  renders pages built from small fixtures. Add the type to its tables:
  - `CONTENT`: what it must show, checked in each layout and theme, in
    publish mode;
  - `FILLABLE`: each fillable field as a placeholder (a badge in each
    layout in preview, a throw naming its location in publish);
  - hidden, and each optional field left empty;
  - the image priority and text-over-image checks, if it shows pictures.

  Blocks are tested with `renderBlock` from `src/testing.tsx`.

## The preview

`make sections-preview` writes `.preview/sections.html`: every page of both
samples, and the full sample in its other layouts, in every theme at 375px
and 1280px. Each row lists its sections and layouts. A section in the
samples shows up in both layouts with nothing to add. Look at it before opening the pull request, and put
a screenshot in the description.

The preview script runs under `scripts/jsx-loader.ts`, because Node cannot
compile JSX. Nothing else uses the loader.

## Checklist

- [ ] Schema and samples changed first (`site-schema-change`)
- [ ] Built from the building blocks; no new block unless two sections need it
- [ ] Theme utilities only: no hex, `style` attribute or arbitrary value
- [ ] Accent only as a fill under on-accent
- [ ] Every fillable value through `Text`, `Heading` or `Fill`
- [ ] Item images in a card grid: every item has one, or none show
- [ ] Images through `Image`, lazy; only the first-section hero sets `priority`
- [ ] Text over an image only through `Backdrop`, on a panel in `PANELS`
- [ ] Headings through `Heading`; no level chosen by hand
- [ ] Links and controls `min-h-tap min-w-tap`; reflows at 320px
- [ ] Section tests for each layout and placeholder; `make check` passes
- [ ] `make sections-preview` looked at in every theme at both widths
