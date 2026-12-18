import type { ReactNode } from "react";
import type { BeforeAfterPair, BeforeAfterSection } from "@solise/site-types";

import { Heading, Image, Section, SIZES, Text } from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";

/** The words on each image: always text, never only its position. */
const LABELS = { before: "Before", after: "After" } as const;

/**
 * One photo of a pair, with its label on it: a solid chip in the scrim's
 * colours, a pair every theme and palette is tested for. The label is part
 * of the figure, so in the wipe it is clipped together with its own photo.
 */
function Photo({
  side,
  mediaId,
  alt,
  wide,
}: {
  readonly side: keyof typeof LABELS;
  readonly mediaId: string;
  readonly alt: string | null | undefined;
  /** Drawn alone across the frame (the wipe), not half of a row. */
  readonly wide: boolean;
}): ReactNode {
  return (
    <figure data-ba={side} className="relative">
      <Image
        mediaId={mediaId}
        sizes={wide ? SIZES.twoThirds : SIZES.half}
        className="aspect-4/3 w-full rounded-large object-cover"
        {...(alt == null ? {} : { alt })}
      />
      <figcaption className="absolute top-3 left-3 rounded-small bg-scrim-solid px-3 py-1 text-small text-on-scrim">
        {LABELS[side]}
      </figcaption>
    </figure>
  );
}

function Pair({
  pair,
  wipe,
}: {
  readonly pair: BeforeAfterPair;
  readonly wipe: boolean;
}): ReactNode {
  return (
    <li data-ba-pair="" className="flex flex-col gap-3">
      <div data-ba-frame="" className="grid gap-3 md:grid-cols-2">
        <Photo
          side="before"
          mediaId={pair.before_id}
          alt={pair.before_alt}
          wide={wipe}
        />
        <Photo
          side="after"
          mediaId={pair.after_id}
          alt={pair.after_alt}
          wide={wipe}
        />
      </div>
      <p data-ba-caption="" className="max-w-text text-body">
        Before and after:{" "}
        <Fill value={pair.caption}>{(caption) => caption}</Fill>
      </p>
    </li>
  );
}

/**
 * Before-and-after photos of the business's work, one to six pairs, each
 * photo labelled "Before" or "After" in text on the photo itself, and under
 * each pair, always on show, "Before and after: <caption>". Captions are the
 * business's own words: never an invented result.
 *
 * - `side_by_side`: the two photos next to each other from `md:` up, the
 *   before above the after on phones.
 * - `wipe`: with motion on (`subtle` or `lively`) and supported, the two
 *   photos share one frame and the after sweeps across the before, from the
 *   whole before to the whole after, as the pair crosses the middle of the
 *   screen (`ba-wipe` in `styles.css`). With `motion: none`, reduced motion
 *   or no support it is drawn exactly as `side_by_side`, so both photos are
 *   always seeable. Both photos, their alt text and both labels are in the
 *   page throughout.
 *
 * Without a heading the section keeps "Before and after" for screen readers.
 */
export function BeforeAfter({
  section,
}: {
  readonly section: BeforeAfterSection;
}): ReactNode {
  const { site } = useRenderState();
  const wipe =
    section.layout === "wipe" && (site.theme.motion ?? "none") !== "none";
  return (
    <Section section={section}>
      <div className="flex flex-col gap-3 md:w-2/3">
        {section.heading == null ? (
          <Heading text="Before and after" visuallyHidden={true} />
        ) : (
          <Heading text={section.heading} />
        )}
        {section.intro == null ? null : (
          <Text value={section.intro} tone="lead" />
        )}
      </div>
      <ul
        data-cards=""
        data-ba-layout={section.layout}
        className={`mt-6 flex flex-col gap-7${wipe ? " ba-wipe" : ""}`}
      >
        {section.pairs.map((pair, index) => (
          // The list is fixed for a render, so the index is a stable key.
          <Pair key={index} pair={pair} wipe={wipe} />
        ))}
      </ul>
    </Section>
  );
}
