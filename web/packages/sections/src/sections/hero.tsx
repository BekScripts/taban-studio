import type { ReactNode } from "react";
import type { HeroSection } from "@solise/site-types";

import {
  Backdrop,
  Heading,
  Image,
  Section,
  SIZES,
  Text,
} from "../blocks/index.ts";
import { useRenderState, useSectionPosition } from "../context.tsx";
import { stillImageId } from "../media.ts";
import { PrimaryAction } from "../shell/primary-action.tsx";

/**
 * The first impression: the headline, a supporting line, the site's primary
 * action (the same button as the header's) and the hero picture. A video
 * shows its poster image only. When the hero is the first visible section,
 * its picture is the page's one eager, high-priority image.
 *
 * - `centered`: the text centred. On phones the picture sits below it; from
 *   the `md:` width up it fills a wide frame behind the text, which sits on a
 *   solid background panel.
 * - `split`: text and picture side by side from `md:` up, stacked on phones
 *   with the text first.
 * - `cover`: the picture fills the section edge to edge, about two thirds of
 *   the screen tall, under a dark scrim, with the text over it in the
 *   scrim's text colour and a button to match (ADR 0013). Without a picture
 *   it is drawn as `centered`.
 */
export function Hero({
  section,
}: {
  readonly section: HeroSection;
}): ReactNode {
  const { site } = useRenderState();
  const priority = useSectionPosition()?.first ?? false;
  const imageId =
    section.media_id == null ? null : stillImageId(site, section.media_id);
  // A cover with no picture to cover is drawn as the centred layout.
  const cover = section.layout === "cover" && imageId !== null;
  const centered = section.layout === "centered" || section.layout === "cover";

  const text = (
    <>
      <Heading text={section.heading} />
      {section.subheading == null ? null : (
        <Text value={section.subheading} tone="lead" />
      )}
      <PrimaryAction variant={cover ? "scrim" : "primary"} />
    </>
  );

  if (cover) {
    return (
      <Section section={section} bleed={true}>
        <div
          data-hero-cover=""
          className="relative isolate flex min-h-cover items-center overflow-hidden"
        >
          <Image mediaId={imageId} priority={priority} fit="cover" />
          {/* The scrim: over the whole picture, so text can sit anywhere. */}
          <div
            data-scrim=""
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-scrim"
          />
          <div className="mx-auto w-full max-w-content px-4 py-section">
            <div className="flex flex-col items-start gap-4 text-on-scrim md:w-2/3">
              {text}
            </div>
          </div>
        </div>
      </Section>
    );
  }

  if (centered) {
    return (
      <Section section={section}>
        {imageId === null ? (
          <div className="mx-auto flex flex-col items-center gap-4 text-center md:w-2/3">
            {text}
          </div>
        ) : (
          <Backdrop
            mediaId={imageId}
            panel="background"
            belowOnPhones={true}
            priority={priority}
            frameClassName="md:aspect-2/1 md:items-center md:justify-center md:rounded-large md:p-7"
            panelClassName="flex flex-col items-center gap-4 text-center md:w-2/3 md:rounded-large md:p-6 md:shadow-card"
          >
            {text}
          </Backdrop>
        )}
      </Section>
    );
  }

  return (
    <Section section={section}>
      {imageId === null ? (
        <div className="mx-auto flex flex-col items-start gap-4 md:w-2/3">
          {text}
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 md:items-center">
          <div className="flex flex-col items-start gap-4">{text}</div>
          <Image
            mediaId={imageId}
            priority={priority}
            sizes={SIZES.half}
            className="rounded-large"
          />
        </div>
      )}
    </Section>
  );
}
