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
   where it is.

## Options

| Variable | Meaning |
| --- | --- |
| `SITE` | The site file, as JSON. Required. |
| `MEDIA` | The folder storage keys are read from. Required. |
| `OUT` | The folder to write. Required. It must be absent or empty, unless `CLEAN=1`. |
| `BASE_URL` | The site's address, such as `https://example.com`. Required unless `PREVIEW=1`; it goes into `sitemap.xml` and `robots.txt`. |
| `PREVIEW=1` | Show placeholders as badges instead of refusing them. `robots.txt` disallows everything and no sitemap is written. |
| `YEAR` | The footer's copyright year. Defaults to the current year. Set it to make a rebuild in a later year byte-identical. |
| `CLEAN=1` | Replace a non-empty output folder. The old folder is removed only after the new one is complete. |

## What is written

- `index.html` for the home page, and `<slug>/index.html` for every other
  page. Each holds its own CSS and no JavaScript.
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

A stopped build writes nothing: the output folder is left as it was.

| Message starts with | What to do |
| --- | --- |
| `The site file is invalid:` | Fix each listed issue. The list comes from the Python parser. |
| `Cannot publish: … is a placeholder` | Fill in the named field, or build with `PREVIEW=1`. |
| `Media "<id>": no file at …` | Put the file in the media folder, or correct the asset's `storage_key`. |
| `Media "<id>": the storage key …` | The key points outside the media folder. Keys must be relative paths inside it, and may not pass through a link that leads out. |
| `Media "<id>": the file is W×H, but the site file says …` | Correct the asset's `width` and `height` in the site file. |
| `The output folder … is not empty` | Choose another folder, or add `CLEAN=1`. |
| `A publish build needs --base-url` | Add `BASE_URL=…`, or build with `PREVIEW=1`. |

## See also

- [Fixture sites](../reference/fixtures.md): three complete sites to build
  with `make build-fixtures`.
- [ADR 0011](../adr/0011-plain-node-static-builder.md): why the builder is a
  plain Node program.
- [Commands](../reference/commands.md): every `make` target.
