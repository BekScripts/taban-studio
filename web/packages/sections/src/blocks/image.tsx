import type { ReactNode } from "react";

import { useRenderState, useSectionPosition } from "../context.tsx";

export interface ImageProps {
  /** An image asset's id from the site file's `media`. */
  readonly mediaId: string;
  /** The `sizes` attribute, for when the builder adds responsive sources. */
  readonly sizes?: string;
  /** Extra classes, for example to crop with `object-cover`. */
  readonly className?: string;
}

/**
 * An image, resolved through the render context's `resolveMedia`: never a
 * URL built here. Always has width, height and alt. Loads lazily, except in
 * the page's first visible section, which is on the first screen.
 */
export function Image({ mediaId, sizes, className }: ImageProps): ReactNode {
  const { context } = useRenderState();
  const firstScreen = useSectionPosition()?.first ?? false;
  const image = context.resolveMedia(mediaId);
  return (
    <img
      src={image.src}
      width={image.width}
      height={image.height}
      alt={image.alt}
      sizes={sizes}
      loading={firstScreen ? "eager" : "lazy"}
      fetchPriority={firstScreen ? "high" : "auto"}
      decoding="async"
      className={
        className ? `h-auto max-w-full ${className}` : "h-auto max-w-full"
      }
    />
  );
}
