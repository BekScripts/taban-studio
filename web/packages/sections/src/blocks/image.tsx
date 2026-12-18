import type { ReactNode } from "react";

import { useRenderState } from "../context.tsx";

export interface ImageProps {
  /** An image asset's id from the site file's `media`. */
  readonly mediaId: string;
  /**
   * The page's largest first-screen image: loads eagerly with high fetch
   * priority. Only the hero sets it, and only when the hero is the first
   * visible section. Every other image loads lazily.
   */
  readonly priority?: boolean;
  /**
   * `natural` keeps the image's own shape, never wider than its container.
   * `cover` fills the nearest positioned ancestor behind its content, cropped
   * to fit: for an image behind a panel (`Backdrop`).
   */
  readonly fit?: "natural" | "cover";
  /**
   * How wide the image is drawn, as a `sizes` value, so the browser can pick
   * from the resolver's `srcSet`. Defaults to the full width of the screen;
   * a layout that draws it narrower says so (see `SIZES`).
   */
  readonly sizes?: string;
  /** Extra classes, for example a radius or `md:` overrides. */
  readonly className?: string;
  /** Alt text for this use, in place of the image's own. */
  readonly alt?: string;
}

/**
 * `sizes` values for the widths layouts draw images at. From `md:` (48rem)
 * up a column is a share of the screen; on phones every image but a gallery
 * tile is full width.
 */
export const SIZES = {
  full: "100vw",
  half: "(min-width: 48rem) 50vw, 100vw",
  twoThirds: "(min-width: 48rem) 67vw, 100vw",
  tile: "(min-width: 48rem) 33vw, 50vw",
} as const;

const FITS = {
  natural: "h-auto max-w-full",
  cover: "absolute inset-0 -z-10 h-full w-full object-cover",
} as const;

/**
 * An image, resolved through the render context's `resolveMedia`: never a
 * URL built here. Always has width, height and alt. Loads lazily unless it
 * is the page's priority image. When the resolver gives several widths, it
 * also has `srcset` and `sizes`.
 */
export function Image({
  mediaId,
  priority = false,
  fit = "natural",
  sizes = SIZES.full,
  className,
  alt,
}: ImageProps): ReactNode {
  const { context } = useRenderState();
  const image = context.resolveMedia(mediaId);
  return (
    <img
      src={image.src}
      width={image.width}
      height={image.height}
      alt={alt ?? image.alt}
      srcSet={image.srcSet}
      sizes={image.srcSet === undefined ? undefined : sizes}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      className={className ? `${FITS[fit]} ${className}` : FITS[fit]}
    />
  );
}
