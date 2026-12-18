---
type: reference
title: Fixture sites
---

# Fixture sites

Six complete, fictional client sites, kept in `fixtures/sites/`. They are
the test data for anything that needs a realistic site: the builder, the team
app, the AI pipeline and the publish flow. Unlike `contracts/examples/valid/full.json`,
which exists to exercise every field, each fixture holds no placeholder and
builds in publish mode.

## The sites

| Folder | Business | Trade | Theme | Primary action | Pages |
| --- | --- | --- | --- | --- | --- |
| `copperlark-plumbing` | Copperlark Plumbing | plumber | `bold` | call | Home, Services, Contact |
| `fern-and-fade-studio` | Fern & Fade Studio | hair salon | `warm` | booking | Home, Our work, Visit |
| `clovermint-lawn-co` | Clovermint Lawn Co. | lawn care | `clean` in the `moss` palette, with a primary colour override | quote | Home, Quote and hours |
| `quillfeather-kitchen` | Quillfeather Kitchen | neighbourhood restaurant | `rich` | order | Home, Menu, Visit |
| `lumenpetal-nail-studio` | Lumenpetal Nail Studio | nail salon | `soft` in the `plum` palette | booking | Home, Prices, Visit |
| `ironquill-barbers` | Ironquill Barbers | barber | `editorial` | booking | Home, Prices |

Where each meets its customers (`business.kind` and `serves`, ADR 0014):

| Folder | `kind` | `serves` | So the footer shows |
| --- | --- | --- | --- |
| `copperlark-plumbing` | `trade` | `on_site` | service areas; no address |
| `fern-and-fade-studio` | `beauty` | `at_location` | the address with directions |
| `clovermint-lawn-co` | `home_services` | `on_site` | service areas; no address |
| `quillfeather-kitchen` | `food` | `at_location` | the address with directions |
| `lumenpetal-nail-studio` | `beauty` | `at_location` | the address with directions |
| `ironquill-barbers` | `beauty` | `at_location` | the address with directions |

How each moves as the visitor scrolls (`theme.motion`), and its palette:

| Folder | `motion` | Palette | And |
| --- | --- | --- | --- |
| `copperlark-plumbing` | `none` | | a `video` section (`wide`) linking to YouTube |
| `fern-and-fade-studio` | `subtle` | | |
| `clovermint-lawn-co` | `subtle` | `moss` | a `before_after` section in `side_by_side` (a lawn) |
| `quillfeather-kitchen` | `lively` | | a background video in its cover hero |
| `lumenpetal-nail-studio` | `subtle` | `plum` | a `video` section (`split`) with English captions; a `before_after` section in `wipe` (two nail pairs) |
| `ironquill-barbers` | `lively` | | the image reveal, carousel depth and the team fan-out; the `editorial` theme |

Each folder holds:

- `site.json`: the site file;
- `media/`: every file its storage keys name.

## What each one covers

Between them the fixtures use every section type in every one of its layouts. A
test fails if a layout loses its last fixture.

| Section | Layout | Copperlark | Fern & Fade | Clovermint | Quillfeather | Lumenpetal | Ironquill |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `about` | `split` | yes |  |  | yes |  |  |
| `about` | `stacked` |  | yes |  |  |  |  |
| `about` | `overlap` |  |  | yes |  |  |  |
| `before_after` | `wipe` |  |  |  |  | yes |  |
| `before_after` | `side_by_side` |  |  | yes |  |  |  |
| `booking` | `embed` |  | yes |  |  | yes |  |
| `booking` | `button` |  | yes |  | yes |  |  |
| `cta_band` | `full_width` | yes |  |  |  |  |  |
| `cta_band` | `inset` | yes |  |  |  | yes |  |
| `cta_band` | `split` |  |  | yes | yes |  |  |
| `faq` | `accordion` | yes |  | yes | yes | yes |  |
| `faq` | `two_column` |  | yes |  |  |  |  |
| `gallery` | `grid` |  |  | yes |  | yes | yes |
| `gallery` | `masonry` |  | yes |  | yes |  |  |
| `hero` | `centered` | yes |  | yes | yes | yes | yes |
| `hero` | `split` |  | yes |  |  | yes |  |
| `hero` | `cover` | yes |  |  | yes |  | yes |
| `highlights` | `strip` | yes |  | yes | yes |  |  |
| `highlights` | `cards` |  | yes |  |  |  |  |
| `location` | `split` |  |  |  | yes | yes |  |
| `location` | `card` |  |  |  | yes |  | yes |
| `price_list` | `columns` |  |  |  | yes |  | yes |
| `price_list` | `cards` |  |  |  | yes | yes |  |
| `quote_form` | `split` | yes |  |  |  |  |  |
| `quote_form` | `centered` |  |  | yes |  |  |  |
| `reviews` | `carousel` | yes |  |  |  | yes | yes |
| `reviews` | `grid` |  | yes |  |  |  |  |
| `reviews` | `featured` |  |  | yes | yes |  |  |
| `service_area_hours` | `side_by_side` | yes |  | yes |  |  |  |
| `service_area_hours` | `stacked` |  | yes |  |  |  |  |
| `services` | `grid` | yes |  | yes |  |  |  |
| `services` | `list` | yes |  |  |  |  |  |
| `services` | `tiles` |  | yes |  |  | yes | yes |
| `team` | `grid` |  |  |  |  | yes | yes |
| `team` | `list` |  | yes |  |  |  |  |
| `video` | `wide` | yes |  |  |  |  |  |
| `video` | `split` |  |  |  |  | yes |  |

Other things worth knowing when picking a fixture:

- **Quillfeather** is the restaurant: a cover hero, a menu as two price
  lists (food in columns with four group links, drinks as cards, one
  deliberately long dish name), a location card and a location split,
  "Order online" as its main action and "Book a table" on its booking
  section. Its Friday has two opening periods, and its four-photo masonry
  gallery is ordered so its two columns end close together. Its cover hero
  plays a six-second background video (`dining-room-loop`, poster
  `dining-room`) through the hero video script (ADR 0015), the only fixture
  page with a script, and it moves `lively`.
- **Lumenpetal** is the nail salon: a team grid with a square photo for each
  of its three technicians and a "Book with <first name>" button to each
  one's own booking page on `booking.example`, services as tiles with icons, a price list as
  cards with a duration on most items and a "from" price, a location split
  with a storefront photo, a booking embed, and "Book an appointment" as its
  main action. Its home page has a `video` section in `split`
  (`studio-tour`, six seconds, with its own 1280×720 poster and
  `studio-tour.en.vtt` captions), and a before-and-after section in `wipe`
  with two nail pairs. It is drawn in the `plum` palette.

- **Ironquill** is the barber, in the poster-style `editorial` theme with
  `lively` motion: a cover hero, services as tiles with icons, a team grid
  of three barbers with photos and booking links (the fan-out under a
  mouse), a reviews carousel (carousel depth on phones), a gallery grid
  (the image reveal) and a location card; and a Prices page. Ten generated
  images, 18 to 36 KB.
- **Copperlark** has few images, a call button everywhere, a cover hero
  and an icon on every service. Its `video` section links to
  `https://www.youtube.com/watch?v=FICTIONAL01`, the provider's documented
  form with an obviously fictional id, over a generated local poster. The
  page never fetches anything from YouTube.
- **Fern & Fade** is a salon customers visit: a street address with
  directions and no service areas, its button "Book an appointment", a
  booking URL, its three stylists as a team list with no photos (one with
  no bio), two social links, a
  review without a rating, and portrait, square and landscape images in one
  gallery. Its booking embed, like Lumenpetal's, is a panel that asks
  `booking.example` for nothing until its "Show the booking calendar" button
  is tapped (ADR 0016); the address never loads in any case.
- **Clovermint** is drawn in the `moss` palette with its own primary colour
  override on top (checked against the palette's colours), has a gallery
  video, a before-and-after pair of a lawn side by side, and no social
  links or address. Its services have images and no icons.

## How they stay fictional

- Place names are invented; no real town or district appears.
- Phone numbers are in the reserved 555-01XX range.
- Every email address and link is on a reserved `.example` domain, but one:
  Copperlark's YouTube link, which must be on the provider's own address to
  be valid. Its id, `FICTIONAL01`, is invented, and it is the only address
  off `.example` the test allows.
- Reviews are by invented people and use the `client_provided` source, so no
  fixture claims a review from a real review site.
- Each business's `about` text says it is fictional test data.
- Highlights are plain statements about how the invented business works.
  None is a licence, an award, a number or a guarantee.

Tests on the Python side check all of these.

## Media

The media is generated, not photographed. Each image is a gradient with a few
boxes and a label such as "Copperlark: van", at the size the site file gives;
a video is the same picture with the gradient turning: two seconds, or six for
Quillfeather's background loop and Lumenpetal's studio tour
(`LONGER_VIDEOS` in the script). A video with captions also gets its WebVTT
file: two cues, its label and "A fictional video, made as test data." Every
image is under 150 KB, and the files are committed.

| Video | Size | Budget |
| --- | --- | --- |
| `clovermint-lawn-co/media/mowing.mp4` (gallery) | 32 KB | 8 MB |
| `lumenpetal-nail-studio/media/studio-tour.mp4` (video section) | 89 KB | 8 MB |
| `quillfeather-kitchen/media/dining-room-loop.mp4` (background) | 132 KB | 4 MB |

`make fixtures-media` regenerates them with `scripts/generate_fixture_media.py`,
which reads each `site.json` and writes one file per media asset. It needs
`ffmpeg` on the machine and installs nothing. Run it after changing a
fixture's media list. The output is the same on every run with the same
`ffmpeg` build.

## Building them

```bash
make build-fixtures
```

This builds all six in publish mode into `build/fixtures/<slug>/` (ignored
by git), each with `https://<slug>.example` as its address. To look at one:

```bash
uv run python -m http.server 8765 --directory build/fixtures/copperlark-plumbing
```

Serve one site per port: pages use addresses from the site's root, so the
sites cannot be served from one folder.

## The section catalog

`make catalog` draws every section type in every layout and all six themes
from these fixtures, each layout moving (`subtle`, `lively`), and each
fixture's home page in three palettes made for its theme. See
[View the section catalog](../how-to/view-the-section-catalog.md).

## Reflow check

```bash
make check-reflow
```

Builds the fixtures and the catalog, opens every page in headless Chrome at
320, 375, 414, 768 and 1024px, and fails if any page is wider than the
screen. It also fails if a footer's last line sits under the action bar, a
price runs off a phone screen, a cover hero's text is cut off its first
screen, a main heading takes too many lines, or an opening period wraps or
runs past the edge of its box. It also fails if any page asks another host
for anything before a tap (ADR 0016), or a booking frame does not load the
calendar after its button is tapped; if a page with motion leaves an element
faded or out of place once it is shown, runs anything at load, or moves
anything with reduced motion or without scroll-timeline support; or if the
hero video does not play after load, or its button does not pause and play
it by keyboard. Pages are shared out among up to six headless
browsers that run side by side, each site served once; the whole run takes
under a minute. It needs Chrome on the machine, so it is not part of
`make check`. Run it after any change to a section.

## Tests

| Test | Checks |
| --- | --- |
| `tests/integration/test_fixture_sites.py` | each parses with `parse_site_file`, `find_placeholders` is empty, the fictional rules above, media files present and small |
| `web/packages/site-types/src/fixtures.test.ts` | each is valid against the JSON Schema; together they cover every layout in the schema |
| `web/packages/sections/src/render.test.ts`, `a11y.test.ts` | every page of each fixture, in every theme, passes the page rules and axe-core |
| `web/apps/builder/src/fixtures.test.ts` | each builds in publish mode: every page, no script, sitemap, robots, the icon, and every local link, image and video leads to a file |
