import type { ReactNode } from "react";
import type { CtaBandSection } from "@solise/site-types";

import { Backdrop, Heading, Section, Text } from "../blocks/index.ts";
import type { ButtonVariant } from "../blocks/index.ts";
import { PrimaryAction } from "../shell/primary-action.tsx";

/**
 * The split layout's content: the heading and text on one side and the
 * action on the other from `md:` up; stacked and left-aligned on phones.
 */
function Split({ section }: { readonly section: CtaBandSection }): ReactNode {
  return (
    <div
      data-cta-split=""
      className="flex flex-col items-start gap-5 md:flex-row md:items-center md:justify-between"
    >
      <div className="flex flex-col gap-3 md:w-2/3">
        <Heading text={section.heading} />
        {section.text == null ? null : (
          <Text value={section.text} tone="lead" />
        )}
      </div>
      <div className="shrink-0">
        <PrimaryAction variant="inverse" />
      </div>
    </div>
  );
}

function Prompt({
  section,
  button,
}: {
  readonly section: CtaBandSection;
  readonly button: ButtonVariant;
}): ReactNode {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <Heading text={section.heading} />
      {section.text == null ? null : <Text value={section.text} tone="lead" />}
      <PrimaryAction variant={button} />
    </div>
  );
}

/**
 * A prompt to take the site's primary action: a heading, a supporting line
 * and the primary action button (the same as the header's).
 *
 * - `full_width`: a band across the page in the primary colour, its text in
 *   `on_primary` and the button inverted. A background image fills the band,
 *   with the text on a solid primary panel.
 * - `inset`: a rounded panel inside the content width, on the surface
 *   colour. A background image fills the panel's frame, with the text on a
 *   solid surface panel.
 * - `split`: a primary-colour band with the heading and text on one side
 *   and the button on the other from `md:` up, stacked on phones. A
 *   background image fills the band, with the split on a solid primary
 *   panel.
 */
export function CtaBand({
  section,
}: {
  readonly section: CtaBandSection;
}): ReactNode {
  const image = section.background_image_id;

  if (section.layout === "split") {
    return image == null ? (
      <Section section={section} band="primary">
        <Split section={section} />
      </Section>
    ) : (
      <Section section={section} band="primary" bleed={true}>
        <Backdrop
          mediaId={image}
          panel="primary"
          frameClassName="px-4 py-section"
          panelClassName="mx-auto max-w-content rounded-large p-5 md:p-7"
        >
          <Split section={section} />
        </Backdrop>
      </Section>
    );
  }

  if (section.layout === "full_width") {
    return image == null ? (
      <Section section={section} band="primary">
        <div className="mx-auto md:w-2/3">
          <Prompt section={section} button="inverse" />
        </div>
      </Section>
    ) : (
      <Section section={section} band="primary" bleed={true}>
        <Backdrop
          mediaId={image}
          panel="primary"
          frameClassName="px-4 py-section"
          panelClassName="mx-auto rounded-large p-5 md:w-2/3 md:p-6"
        >
          <Prompt section={section} button="inverse" />
        </Backdrop>
      </Section>
    );
  }

  return (
    <Section section={section} band="plain">
      {image == null ? (
        <div className="rounded-large bg-surface p-5 shadow-card md:p-7">
          <div className="mx-auto md:w-2/3">
            <Prompt section={section} button="primary" />
          </div>
        </div>
      ) : (
        <Backdrop
          mediaId={image}
          panel="surface"
          frameClassName="rounded-large p-5 md:p-7"
          panelClassName="mx-auto rounded-large p-5 md:w-2/3 md:p-6"
        >
          <Prompt section={section} button="primary" />
        </Backdrop>
      )}
    </Section>
  );
}
