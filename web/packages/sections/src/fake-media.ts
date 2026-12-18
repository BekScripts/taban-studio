/**
 * Stand-ins for the real media resolvers, for tests and the preview: each
 * image becomes a plain grey box of its stored size, and each video an empty
 * source that plays nothing. Not exported; task 1.4
 * supplies the real resolver.
 */
import type { SiteFile } from "@solise/site-types";

import type { MediaResolver, VideoResolver } from "./context.tsx";

function box(width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}"><rect width="100%" height="100%" fill="gray"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Resolves a site's image ids to grey boxes; throws on an unknown id. */
export function fakeMediaResolver(site: SiteFile): MediaResolver {
  return (id) => {
    const asset = site.media?.find((candidate) => candidate.id === id);
    if (asset?.kind !== "image") {
      throw new Error(
        `No image with id ${JSON.stringify(id)} in the site's media.`,
      );
    }
    return {
      src: box(asset.width, asset.height),
      width: asset.width,
      height: asset.height,
      alt: asset.alt,
    };
  };
}

/**
 * Resolves a site's video ids to an empty video of the stored size; throws
 * on an unknown id. Nothing loads: gallery videos use `preload="none"`.
 */
export function fakeVideoResolver(site: SiteFile): VideoResolver {
  return (id) => {
    const asset = site.media?.find((candidate) => candidate.id === id);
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
      ...(captions != null && {
        captions: {
          src: "data:text/vtt,WEBVTT",
          language: captions.language,
          label: captions.label,
        },
      }),
    };
  };
}
