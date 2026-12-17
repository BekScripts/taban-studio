import type { ReactNode } from "react";
import type { AboutSection } from "@solise/site-types";

import { Heading, Image, Section } from "../blocks/index.ts";
import { Fill } from "../fill.tsx";

/** The body's paragraphs: the text split at each blank line. */
function paragraphs(body: string): string[] {
  return body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/**
 * The business's story: a heading, the body text, and an image if set.
 * Without an image, both layouts are the text alone.
 *
 * - `split`: the image, cropped to 4:3, beside the text from `md:` up; on
 *   phones, above it.
 * - `stacked`: a wide crop of the image above the text, in one column two
 *   thirds of the content width from `md:` up.
 */
export function About({
  section,
}: {
  readonly section: AboutSection;
}): ReactNode {
  const text = (
    <div className="flex flex-col gap-3">
      <Heading text={section.heading} />
      <Fill value={section.body}>
        {(body) =>
          paragraphs(body).map((paragraph, index) => (
            // The paragraphs are fixed for a render.
            <p key={index}>{paragraph}</p>
          ))
        }
      </Fill>
    </div>
  );

  if (section.image_id == null) {
    return (
      <Section section={section}>
        <div className="md:w-2/3">{text}</div>
      </Section>
    );
  }

  if (section.layout === "split") {
    return (
      <Section section={section}>
        <div className="grid gap-6 md:grid-cols-2 md:items-center">
          <Image
            mediaId={section.image_id}
            className="aspect-4/3 w-full rounded-large object-cover"
          />
          {text}
        </div>
      </Section>
    );
  }

  return (
    <Section section={section}>
      <div className="flex flex-col gap-5 md:w-2/3">
        <Image
          mediaId={section.image_id}
          className="aspect-2/1 w-full rounded-large object-cover"
        />
        {text}
      </div>
    </Section>
  );
}
