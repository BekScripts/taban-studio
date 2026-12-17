import type { ReactNode } from "react";
import type { GallerySection, VideoAsset } from "@solise/site-types";

import { Heading, Image, Section, SIZES } from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";

/** From this many items, a gallery takes a fourth column on wide screens. */
const MANY = 8;

/** How a tile is shaped: cropped to 4:3, or at the media's own shape. */
const SHAPES = {
  grid: "aspect-4/3 w-full rounded-small object-cover",
  masonry: "h-auto w-full rounded-small",
} as const;

/**
 * A video with the browser's own controls. Nothing downloads until the
 * visitor presses play, and it never plays or repeats by itself. Its poster
 * is the image the site file names; its description is its accessible name.
 */
function Video({
  asset,
  className,
}: {
  readonly asset: VideoAsset;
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
      poster={poster?.src}
      aria-label={asset.alt ?? undefined}
      controls={true}
      preload="none"
      playsInline={true}
      className={className}
    />
  );
}

/**
 * Photos and videos of the business's work, in the site file's order. The
 * heading is optional; without one the section keeps a heading for screen
 * readers only.
 *
 * - `grid`: uniform tiles, each cropped to 4:3.
 * - `masonry`: CSS columns, each tile at its media's own shape.
 *
 * Both are two columns on phones and three from `md:`, and four from `lg:`
 * when there are eight items or more.
 */
export function Gallery({
  section,
}: {
  readonly section: GallerySection;
}): ReactNode {
  const { site } = useRenderState();
  const shape = SHAPES[section.layout];
  // Four columns from `lg:` once there is enough to fill two rows of them.
  const many = section.media_ids.length >= MANY;
  const tiles = section.media_ids.map((id) => {
    const asset = site.media?.find((candidate) => candidate.id === id);
    return asset?.kind === "video" ? (
      <Video asset={asset} className={shape} />
    ) : (
      <Image mediaId={id} sizes={SIZES.tile} className={shape} />
    );
  });
  return (
    <Section section={section}>
      {section.heading == null ? (
        <Heading text="Gallery" visuallyHidden={true} />
      ) : (
        <Heading text={section.heading} />
      )}
      {section.layout === "grid" ? (
        <ul
          className={`mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 ${many ? "lg:grid-cols-4" : ""}`.trim()}
        >
          {tiles.map((tile, index) => (
            // The list is fixed for a render, so the index is a stable key.
            <li key={index}>{tile}</li>
          ))}
        </ul>
      ) : (
        <ul
          className={`mt-6 columns-2 gap-3 md:columns-3 ${many ? "lg:columns-4" : ""}`.trim()}
        >
          {tiles.map((tile, index) => (
            <li key={index} className="mb-3 break-inside-avoid">
              {tile}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
