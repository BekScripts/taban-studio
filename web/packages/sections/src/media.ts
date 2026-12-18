/**
 * Looks up media assets in the site file for the sections that show them.
 */
import type { SiteFile, VideoAsset } from "@solise/site-types";

/**
 * The image to show for a media id: the image itself, or a video's poster
 * image. Where a section shows a still, a video without a poster shows
 * nothing, and this returns null. The site file rules guarantee every id
 * names an asset, and every poster an image.
 */
export function stillImageId(site: SiteFile, mediaId: string): string | null {
  const asset = site.media?.find((candidate) => candidate.id === mediaId);
  if (asset === undefined) return null;
  return asset.kind === "image" ? asset.id : (asset.poster_id ?? null);
}

/**
 * The page's background video: the video of a `cover` hero that is the
 * page's first visible section, when that video has a poster. Null when
 * there is none. Only this video plays by itself, muted and looping, and only
 * through the hero video script (ADR 0015); a cover hero further down the
 * page shows its poster.
 */
export function backgroundVideo(
  site: SiteFile,
  page: SiteFile["pages"][number],
): VideoAsset | null {
  const first = page.sections.find((section) => section.hidden !== true);
  if (
    first?.type !== "hero" ||
    first.layout !== "cover" ||
    first.media_id == null
  ) {
    return null;
  }
  const asset = site.media?.find(({ id }) => id === first.media_id);
  return asset?.kind === "video" && asset.poster_id != null ? asset : null;
}
