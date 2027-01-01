---
name: site-section
description: Add or change a section type, a section layout, the page shell, or a shared building block in @taban/sections. Covers the design rules every section must keep (static HTML, theme tokens only, escaped text, images through the resolver, placeholders, accessibility), the building blocks, the heading rule, text over images, how to test a section and how to add it to the preview. Use whenever the task mentions a section, a layout, the header, footer or navigation, a component in web/packages/sections, renderPage, or the sections preview.
---

# Sections

Every client site is `@taban/sections` rendering a site file. `renderPage`
turns one page into a static HTML document (ADR 0010):

```ts
const html = await renderPage(site, "", {
  mode: "publish", // or "preview"
  resolveMedia, // image id → { src, width, height, alt, srcSet? }
  resolveVideo, // video id → { src, width, height }
  resolveFont, // optional: font file → its address; without it, device fonts
  structuredData, // optional: true writes the head's structured data
  siteUrl, // optional, publish only: the site's https:// address, for the head
});
```

| File | Holds |
| --- | --- |
| `src/render.tsx` | `renderPage`: renders the document, then builds its CSS |
| `src/sections.tsx` | `PageSections`: the page's visible sections, which one is first, and the switch from each type to its component |
| `src/sections/` | one component per section type, `<type>.tsx` |
| `src/blocks/` | the building blocks below |
| `src/shell/` | the document, header, primary action and footer |
| `src/css/styles.css` | the only stylesheet: Tailwind mapped onto the theme's properties |
| `src/css/build.ts` | the only module that calls Tailwind |
| `src/fill.tsx`, `src/placeholders.ts` | placeholder display and the publish guard |
| `src/format.ts` | phone numbers, opening hours, page links |
| `src/media.ts` | the still image for a media id (a video shows its poster), and the page's background video |
| `src/hero-video-script.ts` | the one script a site may carry: the background video's pause and play button (ADR 0015) |
| `src/structured-data.ts` | the page head's structured data: the kind-to-type table, `structuredData` and `jsonForScript` |
| `src/site-url.ts` | the published site's address: the rule for `siteUrl`, and a page's and its link-preview image's address |
| `src/script-check.ts` | `scriptProblems`: which scripts a page may carry. Test support, with its own entry, `@taban/sections/script-check`, so the builder's tests use the same rule |
| `src/layouts.ts` | each type's two layouts, and `withOtherLayouts` for tests and the preview |
| `src/fonts.ts` | which font files a theme needs, and the `@font-face` rules (ADR 0012) |
| `src/icons/generated.ts` | GENERATED: the icons' drawing data |
| `src/catalog.tsx` | `renderCatalog`: the section catalog's pages (`make catalog`) |
| `scripts/sections-preview.ts` | `make sections-preview` |
| `src/links.ts` | links to the site's pages and within a page, which the team app's preview frame changes |
| `src/stand-in-media.ts` | `standInMedia`: labelled stand-ins for media with no file yet, for the team app's preview |

## Add a section type or a layout

1. **Schema first.** The type and its two layouts are declared in the site
   file models, through the `site-schema-change` skill, and appear in
   `valid/full.json`. A component never invents a field.
2. **The component.** `src/sections/<type>.tsx`, one function per section
   type that switches on `section.layout`. A type has two layouts or more
   (`hero` has three); `withLayoutsShifted` in `src/layouts.ts` steps the
   samples through all of them for the tests and the catalog. Build it from the building blocks.
   Add it to the switch in `src/sections.tsx` and its name to
   `sectionNames` in `src/index.ts`. The switch is exhaustive: once the
   schema has the new type, the type check fails until the switch has a case
   for it, and a test holds `sectionNames` to the schema. A new layout also
   goes in `LAYOUTS` in `src/layouts.ts`; a test holds that table to the
   schema too.
3. **Test it** (below), and look at it in the preview at both widths and in
   every theme.

## The team app's preview

The team app renders pages into a sandboxed frame (ADR 0028), passing
`frame` in the render context. A page in the frame opens every link that
names no target in a new window, which the sandbox refuses, so:

- **A link to one of the site's pages goes through `usePageLink(slug)`**,
  and the quote button through `useQuoteLink()`. Never write `pageHref` into
  an `href` in a component.
- **A link within the page passes `useInPageTarget()`** as its `target`.
- Any other link needs nothing: in the frame it does nothing, by design.
- Without `frame` nothing changes; `frame.test.ts` checks every link of every
  fixture and sample page both ways.
- **Every link a section renders must lead somewhere real.** A publish build
  checks every `href`, `src`, `srcset`, `poster` and CSS `url()` on every page
  (`link.broken`, in `web/apps/builder/src/links.ts`): a path or `#fragment`
  must reach a file the build writes and an `id` on its page, and an address
  that leaves the site must be `https:`, or `tel:` or `mailto:` in a link.
  Never render `http:`, a protocol-relative `//…`, or a `data:` address
  outside a preview's stand-in images. See
  [Pre-publish checks](../../../docs/reference/pre-publish-checks.md#links).

`standInMedia(site)` gives a `resolveMedia` and `resolveVideo` pair for media
with no file yet: a hatched `data:` SVG at the stored size, never anything
from the site file in it. `fontFilePath` resolves at run time, so a bundler
leaves it alone; `faceCss` also takes a whole woff2 file as a base64 `data:`
URL, and the document writes no preload for one.

## The rules every section keeps

These are fixed. If a design cannot meet one, stop and ask.

- **Static HTML, no client JavaScript.** Nothing is hydrated. Interaction is
  HTML and CSS only: `<details>` for menus and FAQs, CSS scroll snap for a
  carousel. Never a `<script>`, an event handler or a hook that needs a
  browser. The one exception is the hero video script (ADR 0015), on a page
  whose first section is a `cover` hero with a background video; it has
  rules of its own (below), and no section may add another. The head's
  structured data block is data, not a script that runs (below).
- **Theme tokens only.** Style with the utilities in `styles.css`, which
  point at `themeVariables()`'s properties: `bg-surface`, `text-muted-text`,
  `p-3` to `p-7` (`--space-1` to `--space-7`), `py-section` for a section's
  own top and bottom space, `max-w-text` for running text, `text-small` to
  `text-display`, `rounded-small`, `rounded-large`, `rounded-button`,
  `shadow-card`, `max-w-content`, `font-heading`. Tailwind's default theme is
  not loaded, so `text-lg`, `p-8` or `bg-red-500` build nothing, and a test
  fails on them. Never write a hex colour, a `style` attribute or an
  arbitrary value (`p-[13px]`). The only fixed sizes are `min-h-tap` and
  `min-w-tap` (44px), `min-h-embed` (600px, the booking frame) and the two
  breakpoints: `md:` (768px), where the phone layout gives way to the wide
  one, and `lg:` (1024px), **for column counts only**. Never use `lg:` for
  type, spacing or anything else.

  Not every Tailwind utility builds without its default theme. Bare numbers
  and fractions do: `grid-cols-2`, `col-span-2`, `w-2/3`, `aspect-2/1`,
  `z-10`. Named ones from the default theme do not: `aspect-video`, `lg:`.
  `inset-0` and `p-0` work because `--spacing-0` is defined. An opacity
  modifier (`bg-background/90`) builds the colour without its opacity, so
  never use one. `grid-cols-label` (labels as wide as the longest, values
  beside them), `lift` (the hover state), `disclosure` and `disclosure-marker`
  (a `<summary>` that draws its own marker) are
  plain utilities in `styles.css`, like `shadow-card`. The page test fails
  on any class that builds nothing. That includes marker classes such as
  `group`, so `group-open:` cannot be used: state that depends on a parent
  goes in a utility in `styles.css`. Scroll snap (`snap-x`, `snap-start`),
  CSS columns (`columns-2`) and `whitespace-pre-line` build as they are.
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
  sets `priority`, and a test checks the page has at most one. In the hero
  a video's poster is the picture (`stillImageId` in `src/media.ts`); a
  first-section cover hero may also play it as a background video, over
  the poster (below).
- **Say how wide an image is drawn.** The builder's resolver returns each
  image at several widths (`srcSet`), and the browser picks one from the
  `sizes` value. `Image` defaults to the full screen width; an image drawn
  narrower passes one of `SIZES` (`src/blocks/image.tsx`): `half` for a
  two-column layout, `twoThirds`, or `tile` for gallery tiles. A wrong value
  never breaks the page, it only downloads a larger file than needed. `width`
  and `height` are always written, so nothing shifts while the image loads.
- **Videos play only in the gallery, and only when asked.** A gallery video
  is a native `<video controls preload="none" playsinline>` whose source
  comes from `resolveVideo`, with its poster through `resolveMedia` and its
  `alt` as `aria-label`. Never `autoplay` or `loop`; a test checks both.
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
  `--color-primary`), and text that reflows at 320px (`make check-reflow`). Style the phone layout
  first and add `md:` for wider screens.

### Tone comes from position

**A section never chooses the colour it sits on.** Sections alternate
between the background and the surface tone by their position on the page
(`sectionTones` in `src/tones.ts`), so two neighbours never share one. The
first section, and so a hero, is on the background. A hidden section does
not count.

- `Section` reads the tone from the section's position and paints it. Never
  pass a tone or add `bg-surface` to a section.
- **A card uses the other tone**, so it always reads as a card:
  `useCardClasses()` gives the fill, border, radius and shadow. Never write
  `bg-surface` or `bg-background` on a card by hand.
- A section moves from one tone to the other when the team reorders a page,
  so everything in it must read on both: text, muted text, primary-coloured
  text and icons. A test checks those pairs on both tones in every theme
  and every accepted colour override.
- Every other section, `team` included, takes its tone from its position
  like any other: a `team` grid's cards and a `location` card are in the
  other tone through `useCardClasses()`, and a `team` list's rows are on
  the section's own tone with a border between them.
- Only the call to action band keeps its own treatment
  (`band="primary"` or `band="plain"` on `Section`). It is left out of the
  count, and the sections either side of it alternate as if it were absent.
- A page test fails if two neighbouring sections share a tone.

### Columns and wide screens

- **A grid of cards** takes its classes from `cardGrid(count)`
  (`src/blocks/columns.ts`): one column on phones, two from `md:`, three
  from `lg:` when there are three or more. A short last row is centred, in
  rows of two and in rows of three, so a card is never left alone at the
  edge. Pass the counts that should stay at
  two columns (`cardGrid(count, [4])`: two rows of two).
- The gallery is two columns on phones, three from `md:`, and four from
  `lg:` with eight items or more. A masonry gallery never has more columns
  than half its items, rounded up (`masonryColumns` in `gallery.tsx`), so
  four photos are two columns of two at every width. The two-column FAQ
  stays at two.
- **A `team` grid** uses the tile row (`tiles`, `tile`), not `cardGrid`,
  because its phone count depends on the team: one to a row on phones for
  one or two people, two from three unless a word is too long (below); two
  from `md:`; three from `lg:`, four from `lg:` with eight or more. A short
  last row is centred and the cards in a row are as tall as the tallest.
- **No dead space at 1280px.** A layout that does not fill the content
  width is centred in it (`mx-auto md:w-2/3`), never left against the left
  edge with a third of the screen empty. Look at every layout in the catalog
  at 1280px.
- **No column for content that is not there.** A two-column layout whose
  second block can be absent falls back to one centred column:
  `service_area_hours` in `side_by_side` with no areas to show is drawn as
  `stacked`.
- A carousel's cards fill the row when they all fit; when they do not, their
  widths make the row end part-way through a card (`carouselWidth` in
  `reviews.tsx`), which shows there is more.

### The page head

`Document` (`src/shell/document.tsx`) writes the head; no section adds to
it. What it holds, field by field, is in `docs/reference/page-head.md`.

- **Link-preview tags on every page:** `og:title`, `og:description`,
  `og:type`, `og:site_name` and `twitter:card`, from the page's `seo` and
  `business.name`, none of which can be a placeholder. Never add words.
- **Structured data only when the caller asks** (`structuredData: true` in
  the render context; off by default). One `<script
  type="application/ld+json" data-structured-data="">` in the head: a data
  block, which never runs and loads nothing. `renderPage` fills its slot
  with `structuredDataScript`, whose `jsonForScript` escapes every `<`, `>`,
  `&`, U+2028 and U+2029, so no text can leave the element. Never put the
  JSON in through React or by hand.
- **It says only what the page shows.** The type comes from `kind`, never
  from `trade`. The address only for a business customers visit, never for
  `on_site`; the service areas only for one that travels. A placeholder is
  left out, never written as data or as its note. Never a rating, a review,
  a price or anything the site file doesn't hold.
- **The site's address only on a published page** (`siteUrl` in the render
  context; a publish build passes its base URL). It adds the canonical link,
  `og:url`, `og:image` and the structured data's `url`. `renderPage` refuses
  it in every kind of preview, and refuses anything that isn't exactly an
  `https://` origin, without repeating it in the message. Build an address
  only with `pageUrl` and `shareImageUrl` (`src/site-url.ts`).
- **`og:image` is the image the page's own `seo.image_id` names**, or there
  is none. Never one picked from the page's sections.
- **Without `siteUrl`, every page is byte for byte what it was**, and a test
  checks it. Keep it so when adding to the head.
- **Scripts are checked by kind.** `scriptProblems` in `src/script-check.ts`
  allows the hero video script where the page has a background video, and
  the data block where asked for, each once; any other script fails,
  whatever its `type`. The builder's tests hold every publish page to it.

### The header and the action bar

Both are part of the shell (`src/shell/`), on every page.

- **From `md:` up the header sticks to the top**, on a solid background
  with a border under it. Link targets get `scroll-margin-top`, so a
  section reached by a link is not hidden under it.
- **On phones the header is the wordmark and the menu button** and scrolls
  away. The open menu's links are positioned under the whole header row
  (`absolute top-full`, with the header as their parent), so the wordmark
  and the button never move when it opens. A long business name wraps beside the menu button; it is never
  truncated.
- **On phones the primary action is in the action bar**: one full-width
  filled button fixed to the bottom of the screen, inside the footer. It is
  hidden from `md:` up and in print, keeps clear of the phone's home
  indicator (`env(safe-area-inset-bottom)`), and the footer is padded by
  its height (`pb-bar`). The page's `scroll-padding-bottom` stops a focused
  field or a link target from landing behind it.
- **One height, `--bar-height`**, defined once on `:root` in `styles.css`.
  The bar, the footer's padding and the scroll padding all read it, so they
  cannot drift apart. It is built from fixed lengths only: a theme value
  there would be undefined wherever the theme is scoped (the catalog).
- `make check-reflow` scrolls every page to the bottom at 320, 375 and
  414px and fails if the footer's last line of text reaches the bar. jsdom
  cannot see this; only a browser can.
- A section must not add anything else that is `fixed` or `sticky`.

### Custom properties in `styles.css`

**A theme key is not a custom property.** `--spacing-tap`,
`--spacing-section`, `--container-text` and the rest of the `@theme` block
exist only inside Tailwind's utilities (`min-h-tap`, `py-section`,
`max-w-text`); Tailwind writes their values into the utility and never
defines them on the page. Hand-written CSS that reads one
(`calc(var(--spacing-tap) + …)`) is invalid, and the browser drops the
whole declaration without a word. That is how the footer's padding for the
action bar was once silently zero.

- In hand-written CSS, read only the theme's real properties
  (`--space-3`, `--color-primary`, …, the list in `docs/reference/themes.md`)
  or a property `styles.css` defines itself on `:root` (`--tap`,
  `--bar-height`).
- A page test fails if a page reads a custom property it never defines
  (`undefinedProperties` in `src/testing.tsx`). It runs on every sample,
  fixture and catalog page.

### Type, spacing and depth

- **Never set a font size, a line height or letter spacing by hand.**
  `Heading` and `Text` pick the size; the base styles give each heading
  level its line height, tracking and balanced wrapping. Sizes are fluid
  (`clamp()`), so there is no `md:text-…`.
- **Section space is `py-section`**, which the `Section` block already
  applies. A section adds no vertical padding of its own; a `bleed` child
  uses `py-section` itself. Gaps inside a section use the `--space-*` steps.
- **Running text is `max-w-text`** (about 68 characters). `Text` as a
  paragraph and `Paragraphs` apply it.
- **A card is `useCardClasses()`**: `rounded-large border border-border
  shadow-card` on the tone its section is not on. In `bold` the shadow is a ring that reads
  on a dark page, so never draw a card with a shadow and no border colour of
  its own.
- **Hover is `lift`**: a deeper shadow and, unless the visitor asked for
  less motion, a one-pixel rise. Buttons have it; a card that is a link, or
  holds the one action, may take it. A hover state never changes a colour,
  so it can never break a contrast pair. Text links thicken their
  underline.
- **Buttons.** `primary` is filled in every theme and is for the main
  action. `secondary` is an outline, for a second, lesser action only.

### Icons

`Icon` draws a small line icon inline, in the colour and size of the text
around it: `<Icon name="phone" />`. Icons are Lucide (ISC), copied into
`src/icons/generated.ts`.

- **An icon is decoration.** It is always `aria-hidden`, so the text beside
  it must say the same thing. Never an icon alone as a link or button. A
  page test fails on any `svg` that is not hidden.
- **Use one only where the site file says what the thing is:** a phone
  number, an address, opening hours, a service area, a rating, a link that
  leaves the site, a list bullet, a disclosure marker. Not per service: the
  schema has no field for that.
- **Add one** by adding its Lucide name to `ICON_NAMES` in
  `scripts/generate-icons.ts` and running
  `pnpm --filter @taban/sections run icons` from `web/`. A test fails if
  the generated file is out of date.
- Colour it with a text colour utility (`text-primary`, `text-muted-text`),
  size it with a text size utility (`text-subheading`).

### Reviews

Reviews are where an invented claim does the most harm, so the component
adds nothing of its own.

- The text is shown exactly as stored, whole, with its line breaks
  (`whitespace-pre-line`). Never shorten it, and never use `line-clamp`,
  `truncate`, a maximum height or hidden overflow on a review.
- No summary figure: no average rating, no review count, no "based on".
  A test renders four ratings and checks the page holds no other number.
- Stars are `star` icons, filled up to the rating and outlined after it:
  decoration (`aria-hidden`), beside visually hidden text:
  "Rated 4 out of 5". A review without a rating has no stars and no gap.
- The source is named from a fixed table (`google` is "Google";
  `client_provided` is "Provided by the business"). It links to
  `source_url` when that is set, and is plain text otherwise.

### The gallery

- `grid`: uniform tiles, every one cropped to **4:3** (`aspect-4/3 w-full
  object-cover`), two columns on phones and three from `md:` up. 4:3 is the
  shape of most phone photos, so the crop loses little, and it matches the
  about `split` image.
- `masonry`: CSS columns, each tile at its own shape (`h-auto w-full`) with
  `break-inside-avoid`. No script. Columns fill top to bottom, then left to
  right. At most `ceil(items / 2)` columns (`masonryColumns`), never more
  than the grid's counts. With mixed shapes the columns can still end at
  different heights; the order of the photos decides how evenly.
- The heading is optional; without one the section keeps "Gallery" for
  screen readers only.

### A carousel

A carousel is one row that scrolls sideways: `overflow-x-auto snap-x
snap-mandatory relative` on the container (see the next rule for
`relative`), `shrink-0 snap-start` on each card. On
phones a card is `w-5/6`, so the next one shows at the edge and people see
there is more. The container is `role="region"` with an `aria-label` that
differs from the section's heading (two landmarks with one name fail
axe-core) and `tabindex="0"`, so a keyboard can reach and scroll it; the
base styles draw its focus outline. No script, no autoplay, no arrow
buttons.

### The cover hero's scrim

The `cover` hero draws its text straight over the photograph, on a scrim
(ADR 0013). It is the only place that may.

- The scrim is one `div` over the whole picture: `absolute inset-0 -z-10
  bg-scrim`, after the image, `aria-hidden`. Never a gradient, and never
  over part of the picture.
- **Only the scrim's colours go on it.** Text is `text-on-scrim`. The button
  is `PrimaryAction variant="scrim"`: filled with the scrim's text colour and
  lettered in the scrim's own. Never `text-text`, `text-muted-text`,
  `text-primary` or the primary button: a test fails on any of them inside
  the cover.
- The scrim's colour, opacity and text colour are theme tokens (the
  `site-theme` skill). The worst-case test blends the scrim over white and
  over black and holds the text to 4.5:1 against both. A site file's colour
  overrides never change them.
- The cover is `min-h-cover` tall (about two thirds of the screen, between
  22rem and 44rem). `make check-reflow` checks that its heading, subheading
  and button are all on the first screen at 375 by 667 and 1280 by 720,
  clear of the sticky header and the action bar.
- Without a picture a cover is drawn as `centered`. A video shows its
  poster.

### Third layouts

Since task 1.7d four more section types have three layouts:

- **`services: tiles`**: compact icon-led cards for many short services.
  `tiles tiles-2 md:tiles-3` (and `lg:tiles-4` from eight services) on the
  list; on phones `tiles-1` instead of `tiles-2` when any description is
  over 60 characters, so long descriptions are not two or three words a
  line. Tile text is left-aligned at every width;
  `tile tile-words` on each item: a wrapping flex row, short last row
  centred from `md:`, every tile in a row stretched to the tallest. On
  phones `tile-words` cuts no word shorter than a full row: a tile whose longest word does not
  fit beside its neighbour takes a row of its own, and a tile alone in its
  row fills it. `browser/section-layout.browser.test.ts` measures this in
  every theme. Descriptions are shown in full in
  small text: never clamped, truncated or given a fixed height. A tick on
  every tile unless every service has an icon. No pictures.
- **`reviews: featured`**: the **first review as written in the site file**
  shown large (a decorative quote mark, `aria-hidden`, and lead-size text),
  the rest below in the card grid. Never chosen by rating. With one review,
  the large card alone and nothing below it.
- **`cta_band: split`**: a primary band with the heading and text on one
  side and the button on the other from `md:`; stacked on phones. With an
  image, the same on the solid `primary` panel.
- **`about: overlap`**: a large image with the text on a solid card in the
  other tone. From `md:` it is a twelve-column grid, the card overlapping
  the image by one column. On phones the card sits below the image, pulled
  up a little (`-mt-6`) and inset (`mx-4`), so nothing extends past the
  column. Never a negative side margin.

### Where the business meets its customers

`business.serves` decides what the shell shows (ADR 0014):

| `serves` | Shown | Never shown |
| --- | --- | --- |
| `at_location` | the address with "Get directions" | service areas, even if the file lists some |
| `on_site` | service areas | **the address, anywhere**: many tradespeople work from home |
| `both` | the address with directions, and the service areas | |

- Every address on a page goes through `AddressWithDirections`, which draws
  nothing for an `on_site` business. Never print `business.address` another
  way. The site file rules also refuse a `location` section for an
  `on_site` business.
- "Get directions" is a plain link in a new tab: `business.maps_url`, or a
  maps search for the address (`directionsHref` in `src/format.ts`). Never
  an embedded map, a map image or a maps script.

### Action labels

The main button's words come from `actionLabel(action, kind)` in
`src/labels.ts`: "Book a table" for a restaurant, "Book an appointment" for
a salon. The booking section's button uses the same table.

**A label must never imply a service the business hasn't stated.** "Book a
table" only says what booking means for a restaurant; "Ask about catering"
would claim a service the site file does not, so it is not in the table. A
quote button is "Get a quote" for every kind. Add a label only when it
describes the action the site file already names.

A team member's own booking button comes from `personBookingLabel(kind,
name)`: "Book with <first name>" for the kinds where customers book a person
(`beauty`, `wellness`, `health`, `fitness`, `education`, `pet_care`), and
the business's booking label for every other kind ("Book a table"), since
booking a named plumber or chef would promise what the business may not
offer. Its accessible name always carries the full name and begins with
the words shown: "Book with Odalys Brightwater", "Book a table with Ada
Inventa".

### Location

`location` shows where a business customers visit is: its address with a
full-width "Get directions" button, its phone, its opening hours (the
shared `OpeningHoursList`) and the section's own notes on parking or
access. `split` sets the details beside a storefront photo; `card` puts them
on one centred card, never with a photo, the hours under the address at
every width (two columns in a card left each time range too narrow). Without
a heading it keeps "Find us" for screen readers.

### Opening hours

Every list of opening hours is `OpeningHoursList`: the footer, the service
area and hours section and `location`.

- **A period never breaks inside itself.** Each is its own
  `span.block.whitespace-nowrap` marked `data-period`, so "5:00 PM –
  10:00 PM" is one line, and a day with two periods is two lines.
- From `md:` the list is two aligned columns (`grid-cols-label`). On phones
  each day is a row (`flex flex-wrap`, `md:contents`) with its times pushed
  to the right; in a box too narrow for both (a card on a 320px phone) the
  times drop under the day instead of running past the box's edge.
- `make check-reflow` fails if any period wraps, or runs past the edge of
  the box its list sits in, at any width it measures. The page-width check
  alone cannot see the second: a period can leave its card and still stop
  inside the screen.
- A container that holds the hours must leave room for "Wednesday" and a
  whole period: the footer is one column on phones, two from `md:` and three
  only from `lg:`.

### Video

`video` features one video, and never plays it by itself.

- **A file** from the site's media: the browser's own player, `controls
  preload="none" playsinline`, never `autoplay`, `loop` or `muted`, with
  its poster and, when the video has captions, a `<track kind="captions">`
  (off until the viewer turns it on). Its accessible name is the video's
  alt text. The site file rules require a poster.
- **A YouTube, Vimeo, Instagram or TikTok link**: the local poster under a
  round play button, one plain link (`target="_blank" rel="noopener
  noreferrer"`) with screen-reader text "Play the video on YouTube (opens in
  a new tab)", and "Opens on YouTube" under it. **Nothing from the provider
  loads**: no frame, no thumbnail, no script. Only the providers' documented
  addresses are valid (YouTube watch, youtu.be and Shorts with `si` or `t`;
  Vimeo, unlisted with its hash; Instagram posts and reels; TikTok videos);
  `providerName` names the provider from the host.
- `wide`: the heading and text in a centred column, the video across the
  content width below. `split`: the text beside the video from `md:`,
  above it on phones. Without a heading, "Video" for screen readers.
- Every player is `VideoPlayer` (`src/blocks/video.tsx`): the gallery's too.
  A poster loads as soon as the page does, wherever it sits, so `posterSrc`
  picks the smallest variant at least as wide as it is drawn (1200px wide,
  800px split or in the gallery).

### A background video in the cover hero

A `cover` hero that is the page's **first visible section**, whose media is
a video **with a poster**, gets a background video (ADR 0015):

- The poster is the hero's picture, exactly as a photograph would be: eager,
  high priority, with its `srcset`. It is the page's largest first-screen
  element, and the hero looks finished with it alone.
- Over it, under the scrim, `<video data-hero-video muted loop playsinline
  preload="none" hidden aria-hidden="true">`, with no `autoplay` and no
  controls, and `motion-reduce:hidden`.
- In the hero's corner, `<button data-video-toggle hidden>`: tap-sized,
  filled and lettered like the scrim button (`bg-on-scrim text-scrim-solid
  border-on-scrim focus-visible:outline-on-scrim`), so it shows over any
  frame. Its contrast is tested in every theme in `backdrop.test.ts`.
- `renderPage` inlines `HERO_VIDEO_SCRIPT` into the page's `<script
  data-hero-video>` slot. After `load`, unless the visitor asks for reduced
  motion or saves data, it plays the video and un-hides it and the button;
  the button pauses and plays it. Without the script nothing moves.
- A cover hero further down the page, or a `split` or `centered` hero, shows
  the video's poster only.

### Scroll motion

`theme.motion` is `none` (also when absent), `subtle` or `lively`. It is
CSS only (`motion-subtle`, `motion-lively`, `motion-parallax` in
`styles.css`), driven by scroll, never by time. **Every effect, its guards
and its tests are in the `site-effect` skill**; load it before adding or
changing one. In a section, keep to its markers: `data-cards` on a list of
cards (each card moves in place of the list), `data-carousel` on the reviews
carousel's row (carousel depth), `data-team-grid` on the team grid (the
fan-out), `data-ba` on a before-and-after photo (no entrance effect).

- `Section` puts the motion class on its content wrapper, for every section
  but the page's first visible one. The shell never moves. A `bleed`
  section (a full-width band) has no wrapper, so it does not move.
- What moves: each block directly inside the wrapper, and each card of a
  list marked **`data-cards`** in place of the list. Mark every list of
  cards, tiles, rows or gallery tiles with `data-cards`; leave scrolling
  rows (the carousel) unmarked.
- **Text never fades.** Blocks and cards rise into place (`translate`);
  only `img` and `video` also fade. A block caught on the edge of the first
  screen at load keeps its full contrast.
- Every effect is inside `@supports (animation-timeline: view()) and
  (animation-range: …)` and `@media (prefers-reduced-motion:
  no-preference)`: without support, or for reduced motion, nothing applies
  and everything is in its final place.
- An element finishes within its first 5rem on screen (`animation-range:
  entry 0% entry min(100%, 5rem)`), or once wholly on screen if shorter. On
  phones "on screen" ends at the action bar: `view()` measures from the
  page's scroll padding.
- `lively` rises further, staggers each row's second and third card, and
  drifts a first-section cover hero's picture (`motion-parallax`, scaled
  1.08, `translate` only).
- Only `opacity`, `translate` and `scale` are animated. The keyframes are
  `@theme` keys, so a page without motion carries none of this CSS.
- `make check-reflow` scrolls every page with motion at 375px and 1280px and
  fails if an element shown enough to be finished is not; if anything runs
  at load; if the same effect nests; if the first section or the shell
  moves; or if anything moves with reduced motion, or with the page's
  `@supports` conditions made false (Chrome cannot switch the feature off,
  so the check rewrites the conditions in the loaded page, as a browser
  without support reads them).

### Size budgets

The builder fails, naming the media and the file, when a file is over its
budget (`BUDGETS` in `apps/builder/src/media.ts`): a background video 4 MB,
a section or gallery video 8 MB, each WebP the build writes for an image
(posters included) 300 KB, a captions file 100 KB (and it must begin with
`WEBVTT`). A video that is a background video anywhere meets the background
budget.

### Before and after

`before_after` shows one to six pairs of photos of the same job: a
`before_id` and an `after_id` (images, never the same one), a caption, and
optional alt text per image that replaces the image's own here.

- **Each photo is labelled in text on the photo**, "Before" or "After", in
  a chip filled with `scrim-solid` and lettered in `on-scrim` (contrast
  tested in every theme and palette). Never only by position.
- **Under each pair, always visible:** "Before and after: <caption>", outside
  both photos so no effect clips it. The caption is the business's own
  words: never an invented result.
- `side_by_side`: the two photos next to each other from `md:`, the before
  above the after on phones.
- `wipe`: with motion on and supported, the pair's photos share one frame
  (38rem wide at most, centred) and the after photo sweeps across the before
  from left to right, from the whole before to the whole after, while the
  pair crosses the screen (`ba-wipe` in `styles.css`, the `site-effect`
  skill). Each label is clipped with its own photo. With `motion: none`,
  reduced motion or no support, it is exactly `side_by_side`: the component
  adds `ba-wipe` only when motion is on, and the rules sit in the guards.
- Without a heading it keeps "Before and after" for screen readers.

### Team

`team` shows the people customers meet: each member's name, role and, if
given, a short bio.

- **Members are real people named by the business.** Never invent a person,
  a role, a qualification or a years-of-experience claim. A missing name or
  role is a placeholder. The renderer adds no words about anyone: a test
  checks the section's text is exactly the site file's.
- `grid`: a card per person, the photo on top, square (`aspect-square
  object-cover`), then the name (`h3`), the role (muted) and the bio in
  small text, since the cards can be two to a row on a phone. The grid's
  counts are under "Columns and wide screens".
- `list`: compact rows, a small round photo (`size-7 rounded-full`) beside
  the name and role, the bio below. One column on phones, two from `lg:`.
- **No name or role is cut in a phone's narrow card.** The whole grid goes
  to one card a row below `md:`, so every card and photo stays the same size,
  when any word of a name counts over 7, any word of a role counts over 12,
  or the section is the page's first (names are larger there). `fits` in
  `team.tsx` counts:
  - A word ends at an ordinary space, or after a hyphen (`-`, U+2010) between
    two letters. Never at a no-break space, a non-breaking hyphen, a
    zero-width joiner or anything else.
  - A small letter, a word's first capital and a hyphen count one. `m` and
    `w` in either case, later capitals, and everything else (digits,
    punctuation, accents, other scripts, emoji) count two per UTF-16 unit.
  - **The limits are measured, not proven**: some 6,500 names and words, in
    every theme at 320px. `browser/section-layout.browser.test.ts` draws the
    widest found at each limit. Measure again after changing a theme's
    fonts, sub-heading size or spacing, a card's padding, or the tile gap.
  - Never use `tile-words` here: it gives one person a larger card and photo.
- **A role breaks inside a word only when it is longer than its whole line**
  (`wrap-anywhere`, which a name has from the heading rule), so it can't
  push the page sideways.
- Known limits, each with its own issue: photos at one card a row are still
  asked for at half the screen's width
  ([#144](https://github.com/BekScripts/taban-studio/issues/144)), and a very
  long name can still split in the `list` layout at 320px and in the
  four-column grid
  ([#145](https://github.com/BekScripts/taban-studio/issues/145)).
- **Photos are all or none**, like service card images. Without a photo on
  every member, a grid card shows the person's initials in a
  `bg-primary text-on-primary` circle (`aria-hidden`: the name is right
  below it) and a list row shows no picture.
- A photo's alt text is its media's alt, which the site file requires.
- **Booking buttons are all or none** too: when every member has a
  `booking_url`, each gets a secondary, compact (`px-3`) button to it, in a
  new tab, labelled by `personBookingLabel`; at the foot of a grid card
  (`mt-auto`, full width) or under a list row's bio. When only some members
  have one, none shows, and the section's own booking button stays. With
  buttons, the grid is one card to a row on phones, so each button reads on
  one line.
- Without a heading it keeps "Our team" for screen readers.

### Price lists

`price_list` holds a menu or price list in groups.

- **Every price is a fact from the business.** Never invent, estimate or
  round one. A missing price is a placeholder.
- **Each item's first line** is a flex row: the name (`min-w-0`, may wrap),
  a dotted leader (`flex-1`, `aria-hidden`) and the price (`shrink-0
  whitespace-nowrap`, marked `data-price`). A long name wraps; the price
  stays at the right edge. `make check-reflow` fails if any price runs off a
  phone screen at 320, 375 or 414px.
- Nothing is truncated or clamped.
- **With more than one group**, a wrapping row of tap-sized links at the top
  jumps to each group (`#<section id>-group-<n>`). It wraps; it never
  scrolls sideways.
- `columns` puts each group's items in two columns from `lg:`; `cards` puts
  each group on a card in the card grid.

### Highlights

Three to six short reasons to choose the business (`highlights`), as a
`strip` (icons and labels in one compact row; `Section compact`) or as
`cards` (icon, label and detail in the card grid).

- **The component adds no words.** No counts, no "trusted by", no default
  text: only the labels and details in the site file. An item is a fact the
  business supplied; it is never a licence, an award, a statistic, a
  guarantee or a years-in-business claim unless the intake states it.
- An item without an icon gets a tick. Without a heading the section keeps
  "Highlights" for screen readers only.

### Icons from the site file

A service item and a highlight item may name an `icon` from the fixed list in
`taban-domain` (`ICON_NAMES`): about 70 plain names covering trades, beauty,
food and drink, shops, health, teaching, and practical facts such as parking
and card payment. `scripts/generate-icons.ts` reads that list
from the schema, so the generated module always holds every name; a test
fails if it does not.

- **All or none, and pictures win.** The services grid shows icons only when
  every item has one and no item has a picture. The services list swaps its
  tick for the item's icon only when every item has one.
- To add an icon to the list: add the name to `IconName` in
  `packages/taban-domain/src/taban_domain/site_file/icons.py` (it must be a
  file in `lucide-static/icons`), run `make contracts`, then
  `pnpm --filter @taban/sections run icons` from `web/`.

### A scroll container is `relative`

**Any element that scrolls (`overflow-x-auto`, `overflow-auto`) must also be
`relative`.** Visually hidden text (`VisuallyHidden`, `sr-only`) is
absolutely positioned. Inside a scroll container with no positioned ancestor,
the hidden text of items that are scrolled out of view is laid out against
the page instead, escapes the container's overflow, and makes the whole page
scroll sideways on a phone. It only shows with more items than fit, so a
sample with two cards hides it.

- The page test fails on any `sr-only` element inside a scroll container
  without a positioned ancestor at or inside that container
  (`hiddenTextEscapingScroll` in `src/testing.tsx`).
- That test checks structure, because jsdom has no layout. **Run
  `make check-reflow` after any change to a section.** It builds the fixture
  sites, opens every page in headless Chrome at 320, 375, 414, 768 and 1024px, and
  fails if any page is wider than the screen. Pages are shared out among
  several headless browsers side by side (`--workers`, six at most), each
  with one tab always in front, and each site is served once; the whole
  run, builds included, takes under a minute.

### A form

Only the quote form so far (`src/sections/quote-form.tsx`). Markup only:
task 4.5 wires the submission.

- `<form method="post" data-taban-form="quote">` with no `action`. Task 4.5
  finds the form by that attribute and reads the fields by `name`: `name`,
  `phone`, `email`, `message`. Do not rename them.
- Every field has a visible `<label for>`, the right `type` and
  `autocomplete`, and "(required)" or "(optional)" in words beside the
  label. Validation is the browser's own (`required`, `type`); never
  `novalidate`.
- Fields are `min-h-tap min-w-tap` like every control. Their border is
  `border-muted-text`, not `border-border`: a field is told apart from the
  page by its border alone, which needs 3:1, and the theme's `border`
  colour is below that in `clean` and `warm`. A test checks the colour in
  every theme.
- The honeypot (`referral_code`) sits in a wrapper with `hidden` and
  `aria-hidden="true"`, and has `tabindex="-1"` and `autocomplete="off"`:
  hidden from people, screen readers and the tab order.
- The submit button is `Button` without an `href`.

### An embed

The booking `embed` layout frames a page we do not control, and **asks it
for nothing until the visitor taps** (ADR 0016).

- The `<iframe>` has a `title` and `min-h-embed`, and **no `src`**. Its
  `srcdoc` is the panel from `bookingPanelDocument` (`src/booking-panel.ts`):
  the section's other tone, the theme's colours, the booking host named, and
  one primary button, "Show the booking calendar", a plain link to the
  booking page with `target="_self"` that loads it into the same frame. No
  script. Only the booking address (escaped) and its host go into the panel.
  No `sandbox`: a booking page needs its own scripts once asked for.
- **No client page asks another host for anything before a tap.** Every
  embed, map or widget follows this pattern or is a link. `make
  check-reflow` fails on any request to another host, and taps every
  booking frame's button to check the calendar loads only then.
- Under it, always, a visible link to the same address: "Open booking in a
  new tab" (`target="_blank" rel="noopener noreferrer"`). A provider can
  refuse to be framed, and a frame is cramped on a phone. A test checks the
  link follows every frame.
- axe-core runs with `iframes: false`: it cannot reach into a frame under
  jsdom, and the frame's page is the provider's. The frame element itself is
  still checked.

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
picture itself.** There is one approved exception, the `cover` hero's scrim,
described below; nothing else may use it. Each panel in `PANELS` (`src/blocks/backdrop.tsx`) names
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
A secondary (outline) button also draws primary-coloured text straight onto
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
| `Section` | `section`, `band?` (`primary`, `plain`), `bleed?`, `compact?`, `children` | `<section>` labelled by its heading; spacing, content width, and the tone its position gives it. `band` is only for the call to action band. `bleed` leaves spacing and width to a child that fills the section edge to edge |
| `useCardClasses()` | | the classes of a card in the current section: the other tone, border, radius, shadow |
| `cardGrid(count, twoColumns?)` | | list and item classes for a grid of cards: up to three columns, short last rows centred |
| `Heading` | `text`, `id?`, `sub?`, `visuallyHidden?` | level from the section's position (the heading rule) |
| `Text` | `value`, `tone?` (`body`, `lead`, `muted`), `as?` | escaped text, or the placeholder badge |
| `Button` | `href?`, `children`, `variant?` (`primary`, `secondary`, `inverse`, `scrim`), `full?` | a link drawn with the theme's `--button-*` properties. Without `href` it is a form's submit `<button>`, drawn the same. `inverse` is for a primary-colour background: an `on_primary` fill, primary text, and an `on_primary` focus outline |
| `Image` | `mediaId`, `priority?`, `fit?` (`natural`, `cover`), `sizes?`, `className?` | an image through `resolveMedia`, lazy unless `priority`, with `srcset` and `sizes` when the resolver gives several widths. `cover` fills the frame behind its content |
| `Backdrop` | `mediaId`, `panel`, `belowOnPhones?`, `priority?`, `frameClassName?`, `panelClassName?`, `children` | content over a picture, on a solid panel from `PANELS`. `belowOnPhones` puts the picture under the content on phones. Hero and cta band |
| `VideoPlayer` | `asset`, `posterWidth`, `className` | a video with the browser's controls, `preload="none"`, its poster at about `posterWidth`, and its captions track. Gallery and video section |
| `posterSrc(image, width)` | | the address of an image's variant for a `poster`: the smallest at least `width` wide |
| `OpeningHoursList` | `hours` | Monday to Sunday, one unbreakable line per period, then the note: two columns from `md:`, rows that may wrap on phones. Footer, service area and hours, and location |
| `ServiceAreaList` | `areas` | the service areas, in order. Footer and service area and hours |
| `Paragraphs` | `value` | longer text where a blank line starts a new paragraph, or the placeholder badge. About body and FAQ answer |
| `Icon` | `name`, `filled?`, `className?` | a small inline SVG icon, hidden from screen readers. Used across the shell and most sections |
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
  other layout (`withOtherLayouts`), and every page of the three fixture
  sites, which hold realistic amounts of content. They check one `h1` and
  heading order, landmarks, no hex colour or arbitrary value, every class
  inside the theme tokens, tap targets, hidden text held inside scroll
  containers, no script, and no axe-core violations. A new section
  in `valid/full.json` is covered in every layout by adding it there.
- **Section behaviour** goes in `src/sections/sections.test.ts`, which
  renders pages built from small fixtures. Add the type to its tables:
  - `CONTENT`: what it must show, checked in each layout and theme, in
    publish mode;
  - `FILLABLE`: each fillable field as a placeholder (a badge in each
    layout in preview, a throw naming its location in publish);
  - hidden, and each optional field left empty;
  - the image priority and text-over-image checks, if it shows pictures;
  - `OWN`: a selector only its component produces, for the test that every
    schema type renders through its own component.

  Blocks are tested with `renderBlock` from `src/testing.tsx`.

## The catalog

`make catalog` writes `build/catalog/`: every section type in every layout
and all five themes, drawn from the fixture sites, plus each fixture's home
page in each theme. It is where design work on a section is judged, on a
phone first (the how-to "View the section catalog" says how to open it on
one). `src/catalog.tsx` draws it with the same components and CSS build as
`renderPage`; `@taban/builder` validates the fixtures, prepares their media
and writes the folder.

- A section type shows up when a fixture has one. A layout no fixture uses
  is drawn from a fixture's section switched to it.
- **A new section type must be in a fixture**, or the catalog build throws
  and names it, and `src/catalog.test.ts` fails. That test reads the types
  and layouts from the schema.
- Several themes share a catalog page, so each sample sits in a scope
  (`.cat-scope` plus a class from `themeCss`) instead of under `:root`. A
  section must take every colour and size from the theme's properties, as
  the rules above already require, or it will look wrong there first.
- The catalog's own bars and labels (`.cat…` classes, fixed CSS in
  `catalog.tsx`) are not sections and follow none of the section rules.
  They are never an ancestor of a sample.

## The preview

`make sections-preview` writes `.preview/sections.html`: every page of both
samples, and the full sample in its other layouts, in every theme at 375px
and 1280px. Each row lists its sections and layouts. A section in the
samples shows up in every layout with nothing to add. Look at it before opening the pull request, and put
a screenshot in the description.

The preview script runs under `scripts/jsx-loader.ts`, because Node cannot
compile JSX. The builder runs under the same loader.

## Checklist

- [ ] Schema and samples changed first (`site-schema-change`)
- [ ] Built from the building blocks; no new block unless two sections need it
- [ ] Theme utilities only: no hex, `style` attribute or arbitrary value
- [ ] Accent only as a fill under on-accent
- [ ] Every fillable value through `Text`, `Heading` or `Fill`
- [ ] Item images in a card grid: every item has one, or none show
- [ ] Images through `Image`, lazy; only the first-section hero sets `priority`
- [ ] An image drawn narrower than the screen passes a `SIZES` value
- [ ] Videos through `resolveVideo`: controls, `preload="none"`, never `autoplay` or `loop`
- [ ] Reviews shown whole and unchanged; no average, count or other summary figure
- [ ] Form fields labelled, typed, with `autocomplete`; names unchanged; no `action`
- [ ] An embed has a title and the new-tab link under it, and no `src`: it loads only after a tap
- [ ] Nothing asks another host for anything before a tap (ADR 0016)
- [ ] A team member's button comes from `personBookingLabel`; all or none
- [ ] Text over an image only through `Backdrop`, on a panel in `PANELS` (the cover hero's scrim is the one exception)
- [ ] Icons named in the site file: all or none, and pictures win
- [ ] Button words from `actionLabel`; no label implies an unstated service
- [ ] Any address through `AddressWithDirections`; never shown for `on_site`
- [ ] No script: the hero video script is the only one that runs (ADR 0015); the head's structured data is a data block, written only when asked for
- [ ] The site's address, and anything built from it, only through `siteUrl`: never in a preview
- [ ] Videos through `VideoPlayer`: `preload="none"`, never `autoplay`; captions as a track
- [ ] Nothing loads from another host: a provider video is a plain link
- [ ] Card lists marked `data-cards`; text never fades; motion checked with `make check-reflow`
- [ ] Opening hours through `OpeningHoursList`; its box leaves room for a whole period
- [ ] People's names, roles and bios exactly as the site file has them; nothing added about anyone
- [ ] Heading-voiced text at subheading size uses `small-heading`, never `font-heading`
- [ ] Effects only through the `site-effect` skill; lists marked `data-cards`
- [ ] Before and after: both photos labelled in text, the caption line outside every clip
- [ ] Headings through `Heading`; no level, size or line height chosen by hand
- [ ] Icons through `Icon`, beside text that says the same thing
- [ ] Cards, hover and section space from the utilities above
- [ ] No tone chosen by the section; cards through `useCardClasses()`
- [ ] Grids through `cardGrid`; `lg:` for column counts only
- [ ] Nothing left against the left edge at 1280px with empty space beside it
- [ ] Links and controls `min-h-tap min-w-tap`
- [ ] Anything that scrolls is `relative`; `make check-reflow` passes
- [ ] Section tests for each layout and placeholder; `make check` passes
- [ ] `make catalog` looked at on a phone, in every theme and every layout
