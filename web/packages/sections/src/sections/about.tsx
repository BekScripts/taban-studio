import type { ReactNode } from "react";
import type { AboutSection } from "@solise/site-types";

import {
  Heading,
  Image,
  Paragraphs,
  Section,
  SIZES,
  useCardClasses,
} from "../blocks/index.ts";

/**
 * The business's story: a heading, the body text, and an image if set.
 * Without an image, both layouts are the text alone.
 *
 * - `split`: the image beside the text from `md:` up, cropped to 3:2 there
 *   so a short text is not dwarfed; on phones, above it at 4:3.
 * - `stacked`: a wide crop of the image above the text, in one centred
 *   column two thirds of the content width from `md:` up.
 * - `overlap`: a large image with the text on a solid card overlapping its
 *   edge, in the card tone: beside the image from `md:` up, below it on
 *   phones.
 */
export function About({
  section,
}: {
  readonly section: AboutSection;
}): ReactNode {
  const card = useCardClasses();
  const text = (
    <div className="flex flex-col gap-3">
      <Heading text={section.heading} />
      <Paragraphs value={section.body} />
    </div>
  );

  if (section.image_id == null) {
    return (
      <Section section={section}>
        <div className="mx-auto md:w-2/3">{text}</div>
      </Section>
    );
  }

  if (section.layout === "overlap") {
    return (
      <Section section={section}>
        <div
          data-about-overlap=""
          className="flex flex-col md:grid md:grid-cols-12 md:items-center"
        >
          <Image
            mediaId={section.image_id}
            sizes={SIZES.twoThirds}
            className="aspect-4/3 w-full rounded-large object-cover md:col-span-7 md:col-start-1 md:row-start-1"
          />
          {/* A solid card over the image's edge: the text never sits on
              the picture. On phones it overlaps the image's foot by a little
              and stays inside the column; from md up it covers one twelfth
              of the image's side. */}
          <div
            data-about-card=""
            className={`relative z-1 mx-4 -mt-6 p-5 md:col-span-6 md:col-start-7 md:row-start-1 md:mx-0 md:mt-0 md:p-7 ${card}`}
          >
            {text}
          </div>
        </div>
      </Section>
    );
  }

  if (section.layout === "split") {
    return (
      <Section section={section}>
        <div className="grid gap-6 md:grid-cols-2 md:items-center">
          <Image
            mediaId={section.image_id}
            sizes={SIZES.half}
            className="aspect-4/3 w-full rounded-large object-cover md:aspect-3/2"
          />
          {text}
        </div>
      </Section>
    );
  }

  return (
    <Section section={section}>
      <div className="mx-auto flex flex-col gap-5 md:w-2/3">
        <Image
          mediaId={section.image_id}
          sizes={SIZES.twoThirds}
          className="aspect-2/1 w-full rounded-large object-cover"
        />
        {text}
      </div>
    </Section>
  );
}
