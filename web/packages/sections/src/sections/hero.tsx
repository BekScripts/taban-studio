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
  const centered = section.layout === "centered";

  const text = (
    <>
      <Heading text={section.heading} />
      {section.subheading == null ? null : (
        <Text value={section.subheading} tone="lead" />
      )}
      <PrimaryAction />
    </>
  );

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
