# 0010. Static section rendering, styled through theme properties

- Status: Accepted
- Date: 2026-12-11

## Context

Every client site is the section library rendering a site file (ADR 0007).
Task 1.3 builds twenty section layouts in `@solise/sections`, so before the
first one, task 1.3a had to settle how all of them are built:

- how they are rendered;
- how they read the theme (ADR 0008);
- how they show client photos;
- what happens to a fact the intake did not supply.

The sites are for local service businesses, and mostly visited on phones.
They must be fast (task 1.4's bar is 95 for mobile performance in
Lighthouse), accessible, and must never publish a placeholder. The roadmap's
stack already names React for sections, Tailwind with theme tokens for
styling, and Astro for the builder.

## Decision

- **Static HTML, no client JavaScript.** Sections are React components
  rendered with `renderToStaticMarkup`. Nothing is hydrated. Interaction uses
  HTML and CSS only: `<details>` for the phone menu and FAQs, CSS scroll snap
  for carousels.
  - `renderPage(site, pageSlug, context)` returns the whole document as a
    `Promise<string>`.
  - It is async because Tailwind's compiler is.
- **Tailwind v4, mapped onto the theme's custom properties.**
  `src/css/styles.css` imports Tailwind's preflight and utilities, but not its
  default theme.
  - Every theme key (`--color-surface`, `--spacing-3`, `--radius-button`, …)
    points at a property that the theme sets for the whole page.
  - Since task 1.6 (2026-12-17) the properties are a `:root` rule in a
    `<style>` element in the head, written by `themeCss()`. They were first
    set in the `style` attribute of `<html>`, which pushed `<meta charset>`
    past the first 1024 bytes of the page, where browsers stop looking for
    it. `<meta charset>` is now the first element of the head. The rule is
    inserted as text, like the compiled CSS, so `themeCss()` refuses a
    colour override that is not `#rrggbb` and any value that could end the
    rule.
  - With `@theme inline reference`, Tailwind emits none of the values itself.
  - A class outside the tokens builds nothing, and a test fails on it.
  - The only fixed sizes are the 44px tap target and the `md` breakpoint.
- **CSS built per page, from the classes it uses.**
  - `renderPage` renders the markup, collects its class names, and compiles
    exactly those with `@tailwindcss/node`. The result is inlined in a
    `<style>` element.
  - The compiled CSS is the only string inserted outside React; all site file
    text goes through React's escaping, and `dangerouslySetInnerHTML` is
    banned.
  - Every call to Tailwind lives in `src/css/build.ts`, behind
    `buildCss(classNames)`, and the version is pinned exactly.
  - The optimiser writes `transparent` as `#0000`; `build.ts` writes it back,
    so the CSS holds no hex colour.
- **Images through a resolver.** Components never build a URL.
  - They pass a media id to `context.resolveMedia(id)`, which returns `src`,
    `width`, `height` and `alt`, and since task 1.4 an optional `srcSet`
    (ADR 0011).
  - The static builder (task 1.4) supplies the real resolver; tests and the
    preview use a fake one.
  - Images below the first screen load lazily.
  - Videos have a resolver of their own, added in task 1.3c (2026-12-17):
    `context.resolveVideo(id)` returns `src`, `width` and `height` for a
    `<video>`. The poster goes through `resolveMedia`, and the description
    comes from the site file.
- **Two render modes.**
  - In `preview`, a placeholder shows as a "Needs: …" badge.
  - In `publish`, rendering one throws `UnpublishablePlaceholderError`,
    naming its location in the site file. The locations come from an index
    built before rendering, in the same format as `find_placeholders` in
    solise-domain.
- **Heading levels come from position.** The first visible section's heading
  is the page's `h1`, and every other section's heading is an `h2`. Sections
  never choose a level.
- **JSX, with a loader for the preview only.** Components are written in
  JSX.
  - Node can strip TypeScript types but cannot compile JSX. The preview
    script therefore runs under `scripts/jsx-loader.ts`, a Node load hook
    that compiles `.tsx` with the TypeScript the workspace already has.
  - Vitest compiles JSX itself.
  - The static builder (task 1.4) was expected to compile JSX itself.
    ADR 0011 (2026-12-17) changed that: the builder is a plain Node program
    and runs under the same loader, exported as
    `@solise/sections/jsx-loader`.

## Alternatives considered

- **Hydrated React, or a client framework.** It makes interaction easy, but
  ships a runtime to every visitor's phone, for sites whose only interactions
  are a menu, an FAQ and a carousel. HTML and CSS cover all three.
- **The Tailwind CLI and a generated stylesheet.** This is the documented
  route. But it needs a CSS build step before tests and rendering, a
  generated file to commit, and a freshness check like the contracts' one.
  The CSS also covers every class in the library, not just the page's.
  Compiling per page keeps `renderPage` self-contained.
- **Tailwind's default theme alongside the tokens.** A convenient source of
  sizes and colours, which is exactly the problem: nothing would stop a
  section using `text-lg` or `bg-blue-600`, and the theme would stop being
  the only source of design values.
- **Hand-written CSS per section, with no Tailwind.** No dependency, but
  twenty layouts of bespoke CSS drift from the tokens without anything
  checking them. The utilities plus the "every class compiles" test make
  drift fail.
- **Components without JSX (`createElement`).** No loader is needed, but
  twenty layouts of nested calls are hard to read and review. The loader is
  one small file used by one script.
- **Building image URLs in components.** That would tie every section to a
  storage layout that task 1.4 has not designed yet.

## Consequences

- Published pages carry no JavaScript and only the CSS they use: about
  6–10 KB, minified, inline. There is no stylesheet request.
- A section is the theme's tokens or nothing. A design that needs a new size
  or colour needs a new token first (the `site-theme` skill).
- `renderPage` is async, and calls a native module (`lightningcss`, through
  `@tailwindcss/node`) at render time. It runs in Node, not in a browser.
- `@tailwindcss/node` is not Tailwind's documented API; it is what Tailwind's
  own Vite and PostCSS plugins use. A breaking change touches one module,
  `src/css/build.ts`, and the exact pin means it only arrives on purpose.
- Each render compiles Tailwind afresh, because a compiler remembers every
  class it has seen. That costs tens of milliseconds per page, which is
  nothing at build time.
- **axe-core runs in jsdom, which has no layout,** so colour contrast comes
  back "incomplete".
  - Contrast between tokens is covered by the theme's contrast pairs.
  - Text over an image must sit on a solid panel, or on an overlay strong
    enough for 4.5:1 (the `site-section` skill). That is checked by eye in
    the preview, not by a test.
  - Tap-target size and 320px reflow are likewise enforced by convention and
    a class check, and confirmed in screenshots.
- The heading rule means a section cannot decide to be a page's title. That
  is deliberate.
