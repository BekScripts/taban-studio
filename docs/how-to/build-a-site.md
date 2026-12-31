---
type: how-to
title: Build a static site
---

# Build a static site

Turn a site file and its media into a folder of files that any static host
can serve.

## Before you start

- Run `make setup` once. The build uses both the Python side (to validate
  the site file) and the `web/` workspace (to render it).
- Have the site file as JSON, and a media folder that holds every file the
  site file's `storage_key`s name. A key such as
  `clients/acme/van.jpg` is read from `<media folder>/clients/acme/van.jpg`.

## Steps

1. Build a preview first. Placeholders show as "Needs: …" badges, and
   `robots.txt` tells search engines to stay out:

   ```bash
   make build-site SITE=site.json MEDIA=media OUT=build/site PREVIEW=1
   ```

2. Look at it. Any static file server will do:

   ```bash
   uv run python -m http.server 8765 --directory build/site
   ```

   Then open `http://localhost:8765/`.

3. Build for publishing, with the site's address:

   ```bash
   make build-site SITE=site.json MEDIA=media OUT=build/site \
     BASE_URL=https://example.com CLEAN=1
   ```

   This build refuses a site file that still holds a placeholder, and names
   where it is. It also refuses a page with a broken link (`link.broken`), and
   a page whose link-preview image (`seo.image_id`) has no file or is over
   300 KB at any width. A preview doesn't look at that image, so it won't
   warn you.

   It is **not the publish gate**. The build service runs every
   [pre-publish check](../reference/pre-publish-checks.md) (filler text, alt
   text, contact details against the intake, quote forms) before it starts
   the builder; this command runs only the builder's own checks. Only a
   publish build through the build service may be published.

## Options

| Variable | Meaning |
| --- | --- |
| `SITE` | The site file, as JSON. Required. |
| `MEDIA` | The folder storage keys are read from. Required. |
| `OUT` | The folder to write. Required. It must be absent or empty, unless `CLEAN=1`. |
| `BASE_URL` | The site's address, such as `https://example.com`. Required unless `PREVIEW=1`; it goes into `sitemap.xml`, `robots.txt` and every page's [head](../reference/page-head.md#the-sites-address). To publish it must be exactly `https://` and the host, in lower case: no path, query, fragment, user name or password. One closing `/` is fine. |
| `PREVIEW=1` | Show placeholders as badges instead of refusing them. `robots.txt` disallows everything and no sitemap is written. |
| `STAND_INS=1` | With `PREVIEW=1` only: draw a stand-in for each media file that is not in the media folder, instead of stopping. A missing image becomes a flat grey picture of its shape, a missing video a short grey clip (its poster still shows), and missing captions are left out. Each stand-in is named when the build ends. A publish build refuses this option. |
| `YEAR` | The footer's copyright year. Defaults to the current year. Set it to make a rebuild in a later year byte-identical. |
| `CLEAN=1` | Replace a non-empty output folder. The old folder is removed only after the new one is complete. |
| `REPORT` | Also write what happened to this file, as JSON, whether the build finished or stopped. For programs that run the builder; see below. |

## What is written

- `index.html` for the home page, and `<slug>/index.html` for every other
  page. Each holds its own CSS and no JavaScript but the hero video script,
  where a page has a background video. In a publish build each also names its
  own address and describes the business to search engines
  ([Page head](../reference/page-head.md)).
- `media/`: each image the pages use, as WebP at up to four widths (480,
  800, 1200 and 1600 pixels, never wider than the original), and each video
  the pages use, copied as it is. Media that no visible section uses is left
  out. Image metadata, including GPS coordinates, is removed.
- `fonts/`: the one or two font files the site's theme uses, loaded from
  the site itself. See [Licences](../reference/licences.md).
- `favicon.svg`: a default icon, a rounded square in the theme's primary
  colour with the first letter of the business name. Every page links it.
- `robots.txt`, and in a publish build `sitemap.xml`.

Building twice from the same input gives byte-identical files.

## When the build stops

A stopped build writes nothing: the output folder is left as it was. A
missing media file is reported together with every other missing file, not
only the first.

| Message starts with | What to do |
| --- | --- |
| `The site file is invalid:` | Fix each listed issue. The list comes from the Python parser. |
| `Cannot publish: … is a placeholder` | Fill in the named field, or build with `PREVIEW=1`. |
| `Cannot publish: N broken links on the pages` | Run again with `REPORT=<file>`: the report names each address, the pages it is on and what is wrong. Fix the address, or build with `PREVIEW=1`. |
| `Media "<id>": no file at …` | Put the file in the media folder, or correct the asset's `storage_key`. |
| `Media "<id>": the storage key …` | The key points outside the media folder. Keys must be relative paths inside it, and may not pass through a link that leads out. |
| `Media "<id>": the file is W×H, but the site file says …` | Correct the asset's `width` and `height` in the site file. |
| `The output folder … is not empty` | Choose another folder, or add `CLEAN=1`. |
| `Media "<id>": … an image may be at most 300 KB at each width` | Use a smaller or simpler picture. This includes a page's link-preview image. |
| `A publish build needs --base-url` | Add `BASE_URL=…`, or build with `PREVIEW=1`. |
| `--base-url must be exactly an https:// address` | Give only `https://` and the host, such as `https://example.com`. Every address on the site starts at its root, so a site can't be published under a path. |

## Check the first published site with Google

Do this once, by hand, after the first real site is published. It needs a
public address, so it is not part of any build, test or check here.

1. Open Google's
   [Rich Results Test](https://search.google.com/test/rich-results).
2. Enter the published site's home page address and run the test.
3. Check that it finds one local business with no errors. A warning about a
   missing optional field, such as a price range or an image, is expected:
   the site never states what its site file doesn't hold.
4. For a business that only travels to its customers, an error about a
   missing `address` is expected too. The site leaves the address out on
   purpose, because it is often someone's home. Never add it to clear the
   error.
5. For any other error, open an issue with its text. Don't edit the
   published pages.

## Read the report

With `REPORT=<file>`, the build also writes a JSON file, so a program never
has to parse the messages above:

| Field | Holds |
| --- | --- |
| `outcome` | `built`; `refused` when the site is only not ready (a placeholder or a broken link in a publish build, or a missing media file); `invalid` for anything else that stopped it; `error` for a failure the builder did not expect, which is a bug. |
| `reasons` | Why it stopped, one entry per problem: `code`, `message`, and where known `location` (in the site file) and `media` (the media id). Codes: `arguments`, `environment`, `site_file.invalid`, `placeholder`, `media.missing`, `media.unsafe_key`, `media.invalid`, `link.broken`, `build`, `internal`. For a finished preview, its notes: each broken link that would refuse a publish build. |
| `stand_ins` | Each `media` id and `storage_key` drawn as a stand-in. |
| `files` | Every file written, with its size in `bytes`, sorted by `path`. |

A publish build stops at the first placeholder it meets, so `reasons` names
one. To list every placeholder, use `find_placeholders` from `taban_domain`.

A broken link's message quotes its address, so it is written only to the
report: what the build prints only counts them, and nothing is written into
the output folder.

## What the link check reads

Every `href`, `src`, `srcset`, `poster`, CSS `url()` and `og:url`,
`og:image` and `twitter:image` meta tag on every page. An address inside the
site must lead to a file the build writes, and its `#fragment` to an `id` on
that page. An address that leaves the site must be `https:`, or `tel:` or
`mailto:` in a link; it is never fetched. The rules, in full, are in
[Pre-publish checks](../reference/pre-publish-checks.md#links).

## See also

- [Fixture sites](../reference/fixtures.md): three complete sites to build
  with `make build-fixtures`.
- [ADR 0011](../adr/0011-plain-node-static-builder.md): why the builder is a
  plain Node program.
- [Commands](../reference/commands.md): every `make` target.
