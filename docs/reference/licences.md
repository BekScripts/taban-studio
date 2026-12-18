---
type: reference
title: Licences of shipped assets
---

# Licences of shipped assets

Assets that are copied onto client sites, with the licence each is used
under. Code dependencies are not listed here; their licences are in the
lockfiles.

## Fonts

Every font is self-hosted: the builder copies the file into the site's own
`fonts/` folder ([ADR 0012](../adr/0012-self-hosted-fonts.md)). All eight are
under the SIL Open Font License 1.1, which allows use, embedding and
redistribution, including on commercial sites, and asks that the fonts are
not sold by themselves.

| Family | Used in | Package | Version | File | Size | Licence |
| --- | --- | --- | --- | --- | --- | --- |
| Inter | `clean` (headings and body), `bold` (body) | `@fontsource-variable/inter` | 5.3.2 | `inter-latin-wght-normal.woff2` | 48.4 KB | SIL OFL 1.1 |
| Fraunces | `warm` (headings) | `@fontsource-variable/fraunces` | 5.3.2 | `fraunces-latin-wght-normal.woff2` | 36.4 KB | SIL OFL 1.1 |
| Source Sans 3 | `warm` (body) | `@fontsource-variable/source-sans-3` | 5.3.2 | `source-sans-3-latin-wght-normal.woff2` | 28.9 KB | SIL OFL 1.1 |
| Archivo | `bold` (headings) | `@fontsource-variable/archivo` | 5.3.1 | `archivo-latin-wght-normal.woff2` | 34.9 KB | SIL OFL 1.1 |
| Cormorant | `soft` (headings only) | `@fontsource-variable/cormorant` | 5.3.1 | `cormorant-latin-wght-normal.woff2` | 35.3 KB | SIL OFL 1.1 |
| Jost | `soft` (body) | `@fontsource-variable/jost` | 5.3.1 | `jost-latin-wght-normal.woff2` | 26.6 KB | SIL OFL 1.1 |
| Playfair Display | `rich` (headings) | `@fontsource-variable/playfair-display` | 5.3.1 | `playfair-display-latin-wght-normal.woff2` | 38.4 KB | SIL OFL 1.1 |
| Figtree | `rich` (body) | `@fontsource-variable/figtree` | 5.3.1 | `figtree-latin-wght-normal.woff2` | 20.2 KB | SIL OFL 1.1 |
| Anton | `editorial` (headings at 24px or more on a phone) | `@fontsource/anton` | 5.3.1 | `anton-latin-400-normal.woff2` (one weight) | 18.6 KB | SIL OFL 1.1 |
| Instrument Sans | `editorial` (body, and small headings in bold) | `@fontsource-variable/instrument-sans` | 5.3.1 | `instrument-sans-latin-wght-normal.woff2` | 30.1 KB | SIL OFL 1.1 |

Each package carries its licence text in its `LICENSE` file. The files are
used as published: not renamed inside, subset or modified.

Font bytes per page:

| Theme | Files | Bytes |
| --- | --- | --- |
| `clean` | Inter | 48 KB |
| `warm` | Fraunces, Source Sans 3 | 65 KB |
| `bold` | Archivo, Inter | 83 KB |
| `soft` | Cormorant, Jost | 62 KB |
| `rich` | Playfair Display, Figtree | 59 KB |
| `editorial` | Anton, Instrument Sans | 49 KB |

## Icons

| Set | Package | Version | Licence | Icons used |
| --- | --- | --- | --- | --- |
| Lucide | `lucide-static` | 1.92.0 | ISC | `check`, `chevron-down`, `clock`, `external-link`, `map-pin`, `menu`, `pause`, `phone`, `play`, `star` |

The icons' drawing data is copied into
`web/packages/sections/src/icons/generated.ts`, with the licence named at
the top of the file, and drawn inline as SVG. The ISC licence allows use,
copying and modification with the copyright notice kept.

## Font metrics

The numbers for each font's fallback face are computed from
`@capsizecss/metrics` 4.5.0 (MIT), used only in a test. No file from it is
shipped.

## Adding an asset

Add a row here in the same change. A font or icon set must have an open
licence that allows redistribution on commercial sites (SIL OFL, Apache 2.0,
MIT, ISC or similar); anything else needs a decision first.
