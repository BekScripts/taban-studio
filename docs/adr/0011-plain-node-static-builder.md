# 0011. A plain Node static builder, not Astro

- Status: Accepted
- Date: 2026-12-17

## Context

Task 1.4 builds the static builder: a site file and a media folder in, a
folder any static host can serve out. The roadmap named Astro for it, and
ADR 0010 expected "the Astro builder" to compile the section library's JSX.

Since the roadmap was written, `renderPage` (ADR 0010) has come to return a
whole HTML document: the head, the page's CSS inline, every section, and no
JavaScript. That left little for a framework to do, so the plan for task 1.4
compared what Astro would still add against what it would cost.

| What Astro would add | Needed? |
| --- | --- |
| An image pipeline (`astro:assets`) | No. It works through Astro's own image component or `getImage()` in Astro files. Our images are drawn inside `renderPage`, by React, through `resolveMedia`. Underneath, Astro's pipeline is `sharp`, which can be called directly. |
| A sitemap integration | No. It is about fifteen lines for a list of pages the builder already holds. |
| JSX compilation | No. `@solise/sections` already ships a small Node loader for it. |
| Routing, layouts, the document head | No. `renderPage` returns the whole document. Astro would be one endpoint returning our string. |
| A dev server with live reload | Not now. `make sections-preview` covers design review. |

The cost would be Astro and Vite as dependencies (several hundred packages),
a framework configuration, and a build shaped by Astro's project layout
rather than by three paths on a command line. Task 4.3 will run the builder
once per client from the Python side, with that client's site file and media.

## Decision

We will build sites with a plain Node program, `@solise/builder` in
`web/apps/builder/`, that calls `renderPage` directly. Astro is not used.

- **One command.** `make build-site SITE=… MEDIA=… OUT=…` runs
  `src/cli.ts`. Everything a build needs arrives as an argument.
- **Python validates first.** The builder runs
  `scripts/validate_site_file.py`, which calls `parse_site_file`, and renders
  what the parser prints back. An invalid file stops the build before
  anything is rendered. Python stays the one authority on the site file
  (ADR 0007).
- **`sharp` is the only new dependency.** Images are written as WebP at 480,
  800, 1200 and 1600 pixels wide, never wider than the source, turned by
  their EXIF orientation and stripped of metadata. File names carry a hash of
  their contents.
- **`srcset` reaches the page through the resolver.** `ResolvedImage` gains
  an optional `srcSet`; the `Image` block writes it with a `sizes` value the
  section chooses for its layout. `width` and `height` stay on every image.
- **Two render passes.** `resolveMedia` is synchronous and image work is
  not. The first pass renders with resolvers that only note which media the
  pages use, and stops a publish build on a placeholder. The used media is
  then prepared, and the second pass renders with the finished files.
- **Videos are copied as they are.** `resolveVideo` returns the copied
  file's address and the site file's width and height. Compression is task
  2.5.
- **Storage keys stay inside the media folder.** A key that is absolute,
  climbs out with `..`, or leads out through a symlink stops the build.
- **Reproducible and atomic.** The output holds no dates; the copyright year
  is an option. The site is built in a temporary folder beside the output
  folder and renamed into place, so a failed build leaves nothing behind.
- **The JSX loader is exported** as `@solise/sections/jsx-loader`, so Node
  can run the section library without a compile step. This replaces ADR
  0010's expectation that the builder would compile JSX itself.

## Alternatives considered

- **Astro, as the roadmap named.** Rejected for the reasons in the table: it
  would wrap a function that already returns the finished document, and its
  image pipeline cannot reach images drawn inside `renderPage`.
- **Vite alone, or another bundler, to compile the JSX.** Rejected: nothing
  is bundled or sent to a browser, and the existing loader does the one thing
  needed with the TypeScript already installed.
- **AVIF as well as WebP.** Deferred. It needs `<picture>` with a fallback
  and roughly triples the image work. It can be added inside the builder and
  the `Image` block without changing the site file.
- **Validating with the JSON Schema in TypeScript.** Rejected: the schema
  does not hold the cross-field rules or the migrations, and two validators
  would drift.

## Consequences

- The builder has one runtime dependency beyond the section library, and
  the `web/` workspace gains no framework.
- A build starts a Python process through `uv`, so the builder needs the
  Python side installed. `make setup` installs both, and the builder's tests
  in `make check-web` now need it too.
- Each page is rendered twice. Rendering takes tens of milliseconds a page;
  image encoding dominates the build.
- There is no dev server. If live preview of a whole site is wanted later,
  it is a separate decision.
- A feature that would have come with Astro, such as AVIF, a 404 page or
  redirects, is ours to write when a task asks for it.
- The roadmap's stack line still says "Astro for published sites"; this ADR
  supersedes it.
