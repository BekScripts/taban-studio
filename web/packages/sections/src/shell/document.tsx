import type { ReactNode } from "react";

import { useRenderState } from "../context.tsx";
import { themeFontFiles } from "../fonts.ts";
import { backgroundVideo } from "../media.ts";
import { PageSections } from "../sections.tsx";
import { Footer } from "./footer.tsx";
import { Header } from "./header.tsx";

/**
 * Where `renderPage` puts the theme's custom properties and the page's CSS.
 * The only markup inserted outside React, because React would escape the
 * quotes in a font list. The compiled CSS is the package's own, and
 * `themeCss` checks every theme value before it is written.
 */
export const THEME_SLOT = '<style data-theme=""></style>';
export const CSS_SLOT = '<style data-css=""></style>';

/**
 * Everything a visitor sees: the header, the page's sections and the footer.
 * The catalog draws it inside its own document; `Document` draws it in a
 * site's.
 */
export function PageBody(): ReactNode {
  return (
    <>
      <Header />
      <main id="main" tabIndex={-1} className="focus:outline-none">
        <PageSections />
      </main>
      <Footer />
    </>
  );
}

/**
 * A whole page: the head, with `<meta charset>` first so it sits inside the
 * first 1024 bytes where browsers look for it, then the theme's custom
 * properties, the page's SEO fields and the caller's icon, if it has one, then the skip link, header, sections and footer.
 */
export function Document(): ReactNode {
  const { site, page, context } = useRenderState();
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        <style data-theme="" />
        {context.resolveFont === undefined
          ? null
          : themeFontFiles(site.theme.id).map((file) => (
              <link
                key={file}
                rel="preload"
                as="font"
                type="font/woff2"
                href={context.resolveFont?.(file)}
                crossOrigin="anonymous"
              />
            ))}
        <title>{page.seo.title}</title>
        <meta name="description" content={page.seo.description} />
        {context.faviconHref === undefined ? null : (
          <link rel="icon" type="image/svg+xml" href={context.faviconHref} />
        )}
        <style data-css="" />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only min-h-tap min-w-tap focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:inline-flex focus:items-center focus:bg-background focus:px-3"
        >
          Skip to content
        </a>
        <PageBody />
        {/* The hero video script's slot (ADR 0015), filled by renderPage. */}
        {backgroundVideo(site, page) === null ? null : (
          <script data-hero-video="" />
        )}
      </body>
    </html>
  );
}
