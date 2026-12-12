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
| `src/sections.tsx` | `PageSections`: the page's visible sections, and which one is first |
| `src/blocks/` | the building blocks below |
| `src/shell/` | the document, header, primary action and footer |
| `src/css/styles.css` | the only stylesheet: Tailwind mapped onto the theme's properties |
| `src/css/build.ts` | the only module that calls Tailwind |
| `src/fill.tsx`, `src/placeholders.ts` | placeholder display and the publish guard |
| `src/format.ts` | phone numbers, opening hours, page links |
| `scripts/sections-preview.ts` | `make sections-preview` |

## Add a section type or a layout

1. **Schema first.** The type and its two layouts are declared in the site
   file models, through the `site-schema-change` skill, and appear in
   `valid/full.json`. A component never invents a field.
2. **The component.** `src/sections/<type>.tsx`, one function per section
   type that switches on `section.layout`. Build it from the building blocks.
   Replace the type's stub in `src/sections.tsx` with it, and add its name
   to `sectionNames` in `src/index.ts`.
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
  arbitrary value (`p-[13px]`). The only fixed sizes are `min-h-tap` (44px)
  and the `md:` breakpoint.
- **Accent is a fill.** Only `bg-accent` under `text-on-accent`: never text,
  a border or a thin line (the `site-theme` skill).
- **Text is escaped.** Site file text reaches the page only as React
  children or attributes. `dangerouslySetInnerHTML` is banned by ESLint and
  by a test.
- **Images through the resolver.** Use `Image` with a media id; never build
  a URL. Every image has width, height and alt, and loads lazily unless it is
  in the first visible section.
- **Placeholders.** Any `Fillable` value goes through `Text`, `Heading` or
  `Fill`. In preview a placeholder shows as a "Needs: …" badge; in publish it
  throws `UnpublishablePlaceholderError` with its location. Never hide a
  placeholder, and never substitute a plausible guess.
- **Hidden sections render nothing.** `PageSections` already skips them.
- **Accessible, mobile first.** Landmarks, headings in order, every link and
  control `min-h-tap`, visible focus (the base styles draw it in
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
for text drawn over an image**. Any text over an image or video must sit on
a solid panel (`bg-background` or `bg-surface`), or on a dark overlay strong
enough for 4.5:1 against the lightest part of any photo. The hero (1.3b) and
the call-to-action band are held to this, and it is checked by eye in the
preview.

## Building blocks

Internal to the package (`src/blocks/index.ts`); they work only inside
`renderPage`. Add a block only when two sections need it.

| Block | Props | Does |
| --- | --- | --- |
| `Section` | `section`, `surface?`, `children` | `<section>` labelled by its heading; spacing, content width, optional surface |
| `Heading` | `text`, `id?`, `sub?`, `visuallyHidden?` | level from the section's position (the heading rule) |
| `Text` | `value`, `tone?` (`body`, `lead`, `muted`), `as?` | escaped text, or the placeholder badge |
| `Button` | `href`, `children`, `variant?` (`primary`, `secondary`) | a link drawn with the theme's `--button-*` properties |
| `Image` | `mediaId`, `sizes?`, `className?` | an image through `resolveMedia`, lazy below the first screen |
| `VisuallyHidden` | `children` | screen-reader-only text |
| `Fill` | `value`, `children(value)` | for a fillable value that goes into an attribute, such as a `tel:` link |

## Test it

Tests live beside the code, as `*.test.ts` or `*.test.tsx`.

- **Page checks run for you.** `src/render.test.ts` and `src/a11y.test.ts`
  render every page of both valid samples in every theme, in both modes
  where possible. They check one `h1` and heading order, landmarks, no hex
  colour or arbitrary value, every class inside the theme tokens, tap
  targets, no script, and no axe-core violations. A new section in
  `valid/full.json` is covered by adding it there.
- **Section behaviour** goes in its own test with `renderBlock` from
  `src/testing.tsx`. Test each layout, a placeholder in each fillable field
  (a badge in preview, a throw naming its location in publish), and an
  empty optional field.

## The preview

`make sections-preview` writes `.preview/sections.html`: every page of both
samples in every theme at 375px and 1280px. A section in the samples shows
up with nothing to add. Look at it before opening the pull request, and put
a screenshot in the description.

The preview script runs under `scripts/jsx-loader.ts`, because Node cannot
compile JSX. Nothing else uses the loader.

## Checklist

- [ ] Schema and samples changed first (`site-schema-change`)
- [ ] Built from the building blocks; no new block unless two sections need it
- [ ] Theme utilities only: no hex, `style` attribute or arbitrary value
- [ ] Accent only as a fill under on-accent
- [ ] Every fillable value through `Text`, `Heading` or `Fill`
- [ ] Images through `Image`; text over an image on a panel or overlay
- [ ] Headings through `Heading`; no level chosen by hand
- [ ] Links and controls `min-h-tap`; reflows at 320px
- [ ] Section tests for each layout and placeholder; `make check` passes
- [ ] `make sections-preview` looked at in every theme at both widths
