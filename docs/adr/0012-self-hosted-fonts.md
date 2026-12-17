# 0012. Self-hosted web fonts, with metric-matched fallbacks

- Status: Accepted
- Date: 2026-12-17

## Context

Until task 1.7a every theme used the device's own fonts. That is fast and
free, but every site looked like a default page, and one built on a Mac
looked different on Windows and Android. Client sites must look as finished
as those from the big site builders, which means real typefaces.

Web fonts bring three costs, and the task's brief set a rule for each:

- **Privacy and reliability.** A font requested from a font host tells that
  host about every visitor, and fails when the host does. Fonts must come
  from the site's own folder.
- **Speed.** Fonts are large and block nothing useful. A page may load only
  its theme's fonts, about 120 KB at most, and preload two files at most.
- **Layout shift.** With `font-display: swap` the page shows a device font
  first and swaps. If the two fonts set lines differently, the page jumps.
  Cumulative layout shift must stay 0.

Fonts must also carry an open licence, since each is copied onto every
client's site.

## Decision

We will ship four open-licence font families with the section library and
load them from each site's own folder.

- **The families.** Inter (`clean`, and body text in `bold`), Fraunces and
  Source Sans 3 (`warm`), Archivo (`bold` headings). All are SIL Open Font
  License 1.1. [Licences](../reference/licences.md) lists them.
- **The files.** One file per family: the variable, Latin-subset, weight-axis
  `woff2` from the `@fontsource-variable/*` packages, which are dependencies
  of `@solise/sections`. No italics and no extra axes. The largest theme
  loads 83 KB.
- **Fonts are theme tokens.** `typography.heading_face` and `body_face` in
  the Python catalogue name each theme's family, file, weight range and
  fallback. The font stacks start with the family, then its fallback face,
  then device fonts.
- **Whoever builds a site copies the files.** `themeFontFiles(theme)` names
  them and `fontFilePath(file)` finds them. The builder writes each to
  `/fonts/<name>-<hash>.woff2` and passes `renderPage` a `resolveFont`
  that returns that address. Nothing is fetched at build time or from
  another host at view time.
- **`renderPage` writes the rules.** Given `resolveFont`, the head gets an
  `@font-face` rule per family with `font-display: swap`, and a preload link
  per file: one or two. Without `resolveFont` there are no font rules and
  pages use device fonts, which keeps unit tests free of files.
- **A metric-matched fallback per family.** Each family has a second
  `@font-face`, `"<Family> Fallback"`, whose source is a device font
  (`local("Arial")`, or `local("Georgia")` for Fraunces) with `size-adjust`,
  `ascent-override`, `descent-override` and `line-gap-override`. The
  numbers scale the device font so its average letter is as wide as the web
  font's and its line box is the same height. They are tokens, computed from
  the fonts' published metrics, and a test recomputes them from
  `@capsizecss/metrics`.
- **The catalog and the previews show the real fonts.** The catalog holds
  all four files and preloads none. The two preview pages copy the files to
  `.preview/fonts/`.
- **The type scale is fluid.** Each size is a pair, for a 375px and a 1280px
  screen, written as a `clamp()`. There are no breakpoints for type.

## Alternatives considered

- **A font host's stylesheet and files.** Rejected: a request to a third
  party from every client site, and a dependency on its uptime.
- **Device fonts only.** Rejected: it is the plain look this task exists to
  fix.
- **Static files per weight.** Rejected: two weights of one family already
  outweigh its variable file.
- **`font-display: optional`.** It never shifts, but on a slow first visit
  the web font may not show at all. With matched fallbacks, `swap` shows the
  real font and still does not shift.
- **Subsetting the files ourselves.** Deferred. The packaged Latin subsets
  are 29 to 48 KB. A tighter subset would need a font tool as a dependency
  and would drop characters some business name will need.
- **Fonts chosen in the site file.** Deferred with the site file's logo
  field. A theme is a tested set; free font choice breaks the headline and
  contrast checks.

## Consequences

- Every site makes one or two more requests, 48 to 83 KB in all, from its
  own host. Measured on the fixture sites: Lighthouse performance 100 and
  layout shift 0.
- Text outside the Latin subset falls back to the device font, letter by
  letter. A client who needs another script needs another file.
- Adding a family means a package, a token value, and its licence on the
  licences page. The `site-theme` skill has the steps.
- Fallback matching is by average width. A heading in a heavy weight can
  still wrap one word differently before the swap; its line box does not
  move, so the page does not jump.
- Font packages are data, but they are still dependencies to keep current.
- `renderPage` gains an optional `resolveFont`, and the theme tokens changed
  shape (`scale` holds pairs). `contracts/themes.json` and its schema were
  regenerated; the site file format did not change.
