/**
 * The addresses a published page's head carries: the site's own, a page's
 * and its link-preview image's. All are absolute, on the one `https://`
 * origin the caller gives as `siteUrl`.
 */
import { pageHref } from "./format.ts";

/**
 * The site's origin, such as `https://example.com`, from the `siteUrl` the
 * caller passed.
 *
 * The text must be that origin exactly, with or without one closing `/`. It
 * is compared with the origin `URL` reads from it, so everything `URL` would
 * quietly drop or tidy (a user name, a path, a bare `?` or `#`, a space, a
 * capital, `:443`) is refused, not repaired.
 *
 * @throws Error naming the rule, never the address: it could hold a password.
 */
export function siteOrigin(siteUrl: string): string {
  if (URL.canParse(siteUrl)) {
    const { protocol, origin } = new URL(siteUrl);
    if (
      protocol === "https:" &&
      (siteUrl === origin || siteUrl === `${origin}/`)
    ) {
      return origin;
    }
  }
  throw new Error(
    "siteUrl must be exactly an https:// address and its host, such as https://example.com: no path, query, fragment, user name or password.",
  );
}

/** A page's address: the one the sitemap lists. */
export function pageUrl(origin: string, slug: string): string {
  return origin + pageHref(slug);
}

/**
 * The absolute address of a page's link-preview image.
 *
 * @param origin - The site's origin, from `siteOrigin`.
 * @param src - The image's address, as the media resolver gave it.
 * @param mediaId - The image's id in the site file, for the error.
 * @throws Error if the image is not on the site's own origin: a `data:`
 *   address, a `blob:` one or another host's.
 */
export function shareImageUrl(
  origin: string,
  src: string,
  mediaId: string,
): string {
  const href = URL.canParse(src, origin) ? new URL(src, origin).href : "";
  // Not the URL's `origin`: a `blob:` address, or one with a user name, has
  // the site's too.
  if (!href.startsWith(`${origin}/`)) {
    throw new Error(
      `The link-preview image ${JSON.stringify(mediaId)} is not on the site's own address: a published page only names an image the site holds.`,
    );
  }
  return href;
}
