import type { ReactNode } from "react";

import { useRenderState } from "../context.tsx";
import { themeFontFiles } from "../fonts.ts";
import { useInPageTarget } from "../links.ts";
import { backgroundVideo } from "../media.ts";
import { PageSections } from "../sections.tsx";
import { pageUrl, shareImageUrl } from "../site-url.ts";
import { Footer } from "./footer.tsx";
import { Header } from "./header.tsx";
import { PreviewBanner } from "./preview-banner.tsx";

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
 * properties, the page's SEO fields (with the robots meta for a preview
 * link) and link-preview tags, with the page's own address and image when the
 * caller gives the site's, the structured data's slot when the caller asks
 * for it, and the caller's icon, if it has one, then the preview banner
 * when asked for, the skip link, header, sections and footer.
 */
export function Document(): ReactNode {
  const { site, page, context } = useRenderState();
  const inPageTarget = useInPageTarget();
  // A font inlined as a `data:` URL (the team app's preview) arrives with
  // the page: there is nothing to preload.
  const preloads =
    context.resolveFont === undefined
      ? []
      : themeFontFiles(site.theme.id).flatMap((file) => {
          const href = context.resolveFont?.(file) ?? "";
          return href.startsWith("data:") ? [] : [{ file, href }];
        });
  const { siteUrl } = context;
  const address =
    siteUrl === undefined ? undefined : pageUrl(siteUrl, page.slug);
  // Only the image the page's own `seo` names, never one from its sections.
  const imageId = page.seo.image_id ?? undefined;
  const shareImage =
    siteUrl === undefined || imageId === undefined
      ? undefined
      : shareImageUrl(siteUrl, context.resolveMedia(imageId).src, imageId);
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        {/* In the preview frame, every link that names no target opens a new
            window, which the frame's sandbox refuses. */}
        {context.frame === undefined ? null : <base target="_blank" />}
        <style data-theme="" />
        {preloads.map(({ file, href }) => (
          <link
            key={file}
            rel="preload"
            as="font"
            type="font/woff2"
            href={href}
            crossOrigin="anonymous"
          />
        ))}
        <title>{page.seo.title}</title>
        <meta name="description" content={page.seo.description} />
        {address === undefined ? null : <link rel="canonical" href={address} />}
        {/* A preview link's pages stay out of search engines. */}
        {context.previewLink === true ? (
          <meta name="robots" content="noindex, nofollow" />
        ) : null}
        {/* Link previews. None of these can be a placeholder. */}
        <meta property="og:title" content={page.seo.title} />
        <meta property="og:description" content={page.seo.description} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={site.business.name} />
        {address === undefined ? null : (
          <meta property="og:url" content={address} />
        )}
        {shareImage === undefined ? null : (
          <meta property="og:image" content={shareImage} />
        )}
        <meta name="twitter:card" content="summary" />
        {/* The structured data's slot, filled by renderPage. */}
        {context.structuredData === true ? (
          <script type="application/ld+json" data-structured-data="" />
        ) : null}
        {context.faviconHref === undefined ? null : (
          <link rel="icon" type="image/svg+xml" href={context.faviconHref} />
        )}
        <style data-css="" />
      </head>
      <body>
        {context.previewLink === true ? <PreviewBanner /> : null}
        <a
          href="#main"
          target={inPageTarget}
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
