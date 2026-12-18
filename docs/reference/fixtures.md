---
type: reference
title: Fixture sites
---

# Fixture sites

Five complete, fictional client sites, kept in `fixtures/sites/`. They are
the test data for anything that needs a realistic site: the builder, the team
app, the AI pipeline and the publish flow. Unlike `contracts/examples/valid/full.json`,
which exists to exercise every field, each fixture holds no placeholder and
builds in publish mode.

## The sites

| Folder | Business | Trade | Theme | Primary action | Pages |
| --- | --- | --- | --- | --- | --- |
| `copperlark-plumbing` | Copperlark Plumbing | plumber | `bold` | call | Home, Services, Contact |
| `fern-and-fade-studio` | Fern & Fade Studio | hair salon | `warm` | booking | Home, Our work, Visit |
| `clovermint-lawn-co` | Clovermint Lawn Co. | lawn care | `clean`, with a primary colour override | quote | Home, Quote and hours |
| `quillfeather-kitchen` | Quillfeather Kitchen | neighbourhood restaurant | `rich` | order | Home, Menu, Visit |
| `lumenpetal-nail-studio` | Lumenpetal Nail Studio | nail salon | `soft` | booking | Home, Prices, Visit |

Where each meets its customers (`business.kind` and `serves`, ADR 0014):

| Folder | `kind` | `serves` | So the footer shows |
| --- | --- | --- | --- |
| `copperlark-plumbing` | `trade` | `on_site` | service areas; no address |
| `fern-and-fade-studio` | `beauty` | `at_location` | the address with directions |
| `clovermint-lawn-co` | `home_services` | `on_site` | service areas; no address |
| `quillfeather-kitchen` | `food` | `at_location` | the address with directions |
| `lumenpetal-nail-studio` | `beauty` | `at_location` | the address with directions |

Each folder holds:

- `site.json`: the site file;
- `media/`: every file its storage keys name.

## What each one covers

Between them the fixtures use every section type in every one of its layouts. A
test fails if a layout loses its last fixture.

| Section | Layout | Copperlark | Fern & Fade | Clovermint | Quillfeather | Lumenpetal |
| --- | --- | --- | --- | --- | --- | --- |
| `about` | `split` | yes |  |  | yes |  |
| `about` | `stacked` |  | yes |  |  |  |
| `about` | `overlap` |  |  | yes |  |  |
| `booking` | `embed` |  | yes |  |  | yes |
| `booking` | `button` |  | yes |  | yes |  |
| `cta_band` | `full_width` | yes |  |  |  |  |
| `cta_band` | `inset` | yes |  |  |  | yes |
| `cta_band` | `split` |  |  | yes | yes |  |
| `faq` | `accordion` | yes |  | yes | yes | yes |
| `faq` | `two_column` |  | yes |  |  |  |
| `gallery` | `grid` |  |  | yes |  | yes |
| `gallery` | `masonry` |  | yes |  | yes |  |
| `hero` | `centered` | yes |  | yes | yes | yes |
| `hero` | `split` |  | yes |  |  | yes |
| `hero` | `cover` | yes |  |  | yes |  |
| `highlights` | `strip` | yes |  | yes | yes |  |
| `highlights` | `cards` |  | yes |  |  |  |
| `location` | `split` |  |  |  | yes | yes |
| `location` | `card` |  |  |  | yes |  |
| `price_list` | `columns` |  |  |  | yes |  |
| `price_list` | `cards` |  |  |  | yes | yes |
| `quote_form` | `split` | yes |  |  |  |  |
| `quote_form` | `centered` |  |  | yes |  |  |
| `reviews` | `carousel` | yes |  |  |  | yes |
| `reviews` | `grid` |  | yes |  |  |  |
| `reviews` | `featured` |  |  | yes | yes |  |
| `service_area_hours` | `side_by_side` | yes |  | yes |  |  |
| `service_area_hours` | `stacked` |  | yes |  |  |  |
| `services` | `grid` | yes |  | yes |  |  |
| `services` | `list` | yes |  |  |  |  |
| `services` | `tiles` |  | yes |  |  | yes |
| `team` | `grid` |  |  |  |  | yes |
| `team` | `list` |  | yes |  |  |  |

Other things worth knowing when picking a fixture:

- **Quillfeather** is the restaurant: a cover hero, a menu as two price
  lists (food in columns with four group links, drinks as cards, one
  deliberately long dish name), a location card and a location split,
  "Order online" as its main action and "Book a table" on its booking
  section. Its Friday has two opening periods, and its four-photo masonry
  gallery is ordered so its two columns end close together.
- **Lumenpetal** is the nail salon: a team grid with a square photo for each
  of its three technicians, services as tiles with icons, a price list as
  cards with a duration on most items and a "from" price, a location split
  with a storefront photo, a booking embed, and "Book an appointment" as its
  main action.

- **Copperlark** has the fewest images (two), a call button everywhere, a
  cover hero and an icon on every service.
- **Fern & Fade** is a salon customers visit: a street address with
  directions and no service areas, its button "Book an appointment", a
  booking URL, its three stylists as a team list with no photos (one with
  no bio), two social links, a
  review without a rating, and portrait, square and landscape images in one
  gallery. Its booking embed frames `booking.example`, which never loads.
- **Clovermint** overrides the theme's primary colour, has the only video,
  and has no social links or address. Its services have images and no
  icons.

## How they stay fictional

- Place names are invented; no real town or district appears.
- Phone numbers are in the reserved 555-01XX range.
- Every email address and link is on a reserved `.example` domain.
- Reviews are by invented people and use the `client_provided` source, so no
  fixture claims a review from a real review site.
- Each business's `about` text says it is fictional test data.
- Highlights are plain statements about how the invented business works.
  None is a licence, an award, a number or a guarantee.

Tests on the Python side check all of these.

## Media

The media is generated, not photographed. Each image is a gradient with a few
boxes and a label such as "Copperlark: van", at the size the site file gives;
the video is two seconds of the same picture. Every file is under 150 KB, and
the files are committed.

`make fixtures-media` regenerates them with `scripts/generate_fixture_media.py`,
which reads each `site.json` and writes one file per media asset. It needs
`ffmpeg` on the machine and installs nothing. Run it after changing a
fixture's media list. The output is the same on every run with the same
`ffmpeg` build.

## Building them

```bash
make build-fixtures
```

This builds all five in publish mode into `build/fixtures/<slug>/` (ignored
by git), each with `https://<slug>.example` as its address. To look at one:

```bash
uv run python -m http.server 8765 --directory build/fixtures/copperlark-plumbing
```

Serve one site per port: pages use addresses from the site's root, so the
sites cannot be served from one folder.

## The section catalog

`make catalog` draws every section type in every layout and all five themes
from these fixtures. See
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
runs past the edge of its box. Pages are shared out among up to six headless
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
