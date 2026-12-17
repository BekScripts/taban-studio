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
  /** The `sizes` attribute, for when the builder adds responsive sources. */
  readonly sizes?: string;
  /** Extra classes, for example a radius or `md:` overrides. */
  readonly className?: string;
}

const FITS = {
  natural: "h-auto max-w-full",
  cover: "absolute inset-0 -z-10 h-full w-full object-cover",
} as const;

/**
 * An image, resolved through the render context's `resolveMedia`: never a
 * URL built here. Always has width, height and alt. Loads lazily unless it
 * is the page's priority image.
 */
export function Image({
  mediaId,
  priority = false,
  fit = "natural",
  sizes,
  className,
}: ImageProps): ReactNode {
  const { context } = useRenderState();
  const image = context.resolveMedia(mediaId);
  return (
    <img
      src={image.src}
      width={image.width}
      height={image.height}
      alt={image.alt}
      sizes={sizes}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      className={className ? `${FITS[fit]} ${className}` : FITS[fit]}
    />
  );
}
