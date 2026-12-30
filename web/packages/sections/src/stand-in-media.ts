/**
 * Stand-ins for media that has no file yet: the team app's preview draws each
 * image as a hatched panel of its stored size, labelled "Photo to come" (or
 * "Video to come" for a video's poster) with its size, and each video as an
 * empty source behind such a poster. Nothing is fetched: every address is a
 * `data:` URL, and nothing from the site file is written into one.
 */
import type { SiteFile } from "@taban/site-types";

import type { MediaResolver, VideoResolver } from "./context.tsx";

/** A `data:` SVG of the given size, hatched, with a label in the middle. */
function standIn(width: number, height: number, what: string): string {
  const label = `${what} to come · ${String(width)} × ${String(height)}`;
  // About sixteen characters' width fits across the panel, and the label is
  // never more than a quarter of its height.
  const size = Math.max(1, Math.floor(Math.min(width / 16, height / 4)));
  const stripe = Math.max(4, Math.round(Math.min(width, height) / 24));
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}">`,
    `<defs><pattern id="h" width="${String(stripe * 2)}" height="${String(stripe * 2)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`,
    `<rect width="${String(stripe)}" height="${String(stripe * 2)}" fill="rgb(214,214,214)"/></pattern></defs>`,
    `<rect width="100%" height="100%" fill="rgb(236,236,236)"/>`,
    `<rect width="100%" height="100%" fill="url(#h)"/>`,
    `<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${String(size)}" fill="rgb(51,51,51)">${label}</text>`,
    `</svg>`,
  ].join("");
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Resolvers that draw every image and video of a site as a stand-in at the
 * size the site file stores, never a broken image.
 *
 * @param site - A validated site file: every id a page asks for is in its
 *   media.
 * @returns A `resolveMedia` and `resolveVideo` pair for `renderPage`.
 * @throws Error, from either resolver, for an id that is not an image or a
 *   video of the site.
 */
export function standInMedia(site: SiteFile): {
  readonly resolveMedia: MediaResolver;
  readonly resolveVideo: VideoResolver;
} {
  const media = site.media ?? [];
  const posters = new Set(
    media.flatMap((asset) =>
      asset.kind === "video" && asset.poster_id != null
        ? [asset.poster_id]
        : [],
    ),
  );
  return {
    resolveMedia: (id) => {
      const asset = media.find((candidate) => candidate.id === id);
      if (asset?.kind !== "image") {
        throw new Error(
          `No image with id ${JSON.stringify(id)} in the site's media.`,
        );
      }
      const what = posters.has(id) ? "Video" : "Photo";
      return {
        src: standIn(asset.width, asset.height, what),
        width: asset.width,
        height: asset.height,
        alt: asset.alt,
      };
    },
    resolveVideo: (id) => {
      const asset = media.find((candidate) => candidate.id === id);
      if (asset?.kind !== "video") {
        throw new Error(
          `No video with id ${JSON.stringify(id)} in the site's media.`,
        );
      }
      const { captions } = asset;
      return {
        src: "data:video/mp4,",
        width: asset.width,
        height: asset.height,
        poster: standIn(asset.width, asset.height, "Video"),
        ...(captions != null && {
          captions: {
            src: "data:text/vtt,WEBVTT",
            language: captions.language,
            label: captions.label,
          },
        }),
      };
    },
  };
}
