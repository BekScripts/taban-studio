/**
 * What the site preview shows: which page of a site file, at which width.
 * Values come from the URL, so each is looked up in a `Map` of the allowed
 * ones and anything else falls back to a default. Pure: the App Router page
 * and the frame's route both use it.
 */

/** A width the preview can show a page at. */
export interface PreviewWidth {
  readonly pixels: number;
  /** What the switcher calls it. */
  readonly name: string;
}

/** The default width, and the one a phone shows across its whole screen. */
export const PHONE: PreviewWidth = { pixels: 375, name: "Phone" };

/** Phone, tablet and desktop. */
export const PREVIEW_WIDTHS: readonly PreviewWidth[] = [
  PHONE,
  { pixels: 768, name: "Tablet" },
  { pixels: 1280, name: "Desktop" },
];

const BY_PIXELS = new Map(
  PREVIEW_WIDTHS.map((width) => [String(width.pixels), width]),
);

/** The width a URL value names, or phone when it names none. */
export function previewWidth(value: string | undefined): PreviewWidth {
  return BY_PIXELS.get(value ?? "") ?? PHONE;
}

/** A page of a site file, as the preview lists it. */
export interface PreviewPage {
  readonly slug: string;
  readonly label: string;
}

/**
 * The pages of a site file, in the order its navigation lists them. The file
 * has passed the API's checks; this reads only what the switcher needs, and
 * nothing at all from anything that isn't shaped like a page.
 */
export function previewPages(siteFile: unknown): PreviewPage[] {
  const pages =
    typeof siteFile === "object" && siteFile !== null && "pages" in siteFile
      ? siteFile.pages
      : [];
  if (!Array.isArray(pages)) return [];
  return pages.flatMap((page: unknown) => {
    if (typeof page !== "object" || page === null) return [];
    const slug = "slug" in page ? page.slug : undefined;
    const label = "nav_label" in page ? page.nav_label : undefined;
    return typeof slug === "string"
      ? [{ slug, label: typeof label === "string" ? label : slug }]
      : [];
  });
}

/**
 * The page a URL value names. `found` is false when it names a page the
 * version doesn't have, such as one a newer version removed: the home page
 * (or the first) is shown instead.
 */
export function previewPage(
  pages: readonly PreviewPage[],
  value: string | undefined,
): { readonly page: PreviewPage | undefined; readonly found: boolean } {
  const bySlug = new Map(pages.map((page) => [page.slug, page]));
  const named = value === undefined ? undefined : bySlug.get(value);
  if (named !== undefined) return { page: named, found: true };
  return {
    page: bySlug.get("") ?? pages[0],
    found: value === undefined || value === "",
  };
}
