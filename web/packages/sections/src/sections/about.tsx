import type { ReactNode } from "react";
import type { AboutSection } from "@solise/site-types";

import { Heading, Image, Paragraphs, Section, SIZES } from "../blocks/index.ts";

/**
 * The business's story: a heading, the body text, and an image if set.
 * Without an image, both layouts are the text alone.
 *
 * - `split`: the image beside the text from `md:` up, cropped to 3:2 there
 *   so a short text is not dwarfed; on phones, above it at 4:3.
 * - `stacked`: a wide crop of the image above the text, in one centred
 *   column two thirds of the content width from `md:` up.
 */
export function About({
  section,
}: {
  readonly section: AboutSection;
}): ReactNode {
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
