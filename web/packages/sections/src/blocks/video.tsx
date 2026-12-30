import type { ReactNode } from "react";
import type { VideoAsset } from "@taban/site-types";

import type { ResolvedCaptions, ResolvedImage } from "../context.tsx";
import { useRenderState } from "../context.tsx";

/**
 * The address of an image's variant for a video's `poster`. A browser
 * fetches a poster as soon as the page loads, wherever the video sits, and a
 * poster takes one address with no `srcset`. So it is the smallest variant
 * at least `width` wide, or the largest there is, never more than needed.
 */
export function posterSrc(image: ResolvedImage, width: number): string {
  if (image.srcSet === undefined) return image.src;
  const variants = image.srcSet
    .split(",")
    .map((entry) => entry.trim().split(/\s+/))
    .flatMap(([url, size]) =>
      url === undefined || size === undefined
        ? []
        : [{ url, width: Number.parseInt(size, 10) }],
    )
    .sort((a, b) => a.width - b.width);
  return (
    variants.find((variant) => variant.width >= width)?.url ??
    variants.at(-1)?.url ??
    image.src
  );
}

/** A video's captions, as the `<track>` every player carries. */
export function CaptionsTrack({
  captions,
}: {
  readonly captions: ResolvedCaptions | undefined;
}): ReactNode {
  return captions === undefined ? null : (
    <track
      kind="captions"
      src={captions.src}
      srcLang={captions.language}
      label={captions.label}
    />
  );
}

/**
 * A video with the browser's own controls. Nothing downloads until the
 * visitor presses play, and it never plays or repeats by itself. Its poster
 * is the image the site file names, at about `posterWidth` pixels; its
 * description is its accessible name; its captions, if any, are a track the
 * player offers, off until the viewer turns them on.
 */
export function VideoPlayer({
  asset,
  posterWidth,
  className,
}: {
  readonly asset: VideoAsset;
  /** How wide the poster is drawn at most: picks its variant. */
  readonly posterWidth: number;
  readonly className: string;
}): ReactNode {
  const { context } = useRenderState();
  const video = context.resolveVideo(asset.id);
  const poster =
    asset.poster_id == null ? undefined : context.resolveMedia(asset.poster_id);
  return (
    <video
      src={video.src}
      width={video.width}
      height={video.height}
      poster={
        poster === undefined ? video.poster : posterSrc(poster, posterWidth)
      }
      aria-label={asset.alt ?? undefined}
      controls={true}
      preload="none"
      playsInline={true}
      className={className}
    >
      <CaptionsTrack captions={video.captions} />
    </video>
  );
}
