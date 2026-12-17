import type { ReactNode } from "react";

import { useRenderState } from "../context.tsx";
import { PageSections } from "../sections.tsx";
import { themeVariables } from "../theme.ts";
import { Footer } from "./footer.tsx";
import { Header } from "./header.tsx";

/**
 * Where `renderPage` puts the page's CSS. The only markup inserted outside
 * React: the compiled CSS is the package's own, never site file text.
 */
export const CSS_SLOT = '<style data-css=""></style>';

/**
 * A whole page: the theme's custom properties on `<html>`, the head from the
 * page's SEO fields and the caller's icon, if it has one, then the skip link, header, sections and footer.
 */
export function Document(): ReactNode {
  const { site, page, context } = useRenderState();
  const variables = themeVariables(site.theme.id, site.theme);
  return (
    <html lang="en" style={variables}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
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
        <Header />
        <main id="main" tabIndex={-1} className="focus:outline-none">
          <PageSections />
        </main>
        <Footer />
      </body>
    </html>
  );
}
