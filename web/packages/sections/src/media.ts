/**
 * Looks up media assets in the site file for the sections that show them.
 */
import type { SiteFile } from "@solise/site-types";

/**
 * The image to show for a media id: the image itself, or a video's poster
 * image. Video playback is not rendered, so a video without a poster shows
 * nothing and this returns null. The site file rules guarantee every id
 * names an asset, and every poster an image.
 */
export function stillImageId(site: SiteFile, mediaId: string): string | null {
  const asset = site.media?.find((candidate) => candidate.id === mediaId);
  if (asset === undefined) return null;
  return asset.kind === "image" ? asset.id : (asset.poster_id ?? null);
}
