import type { ReactNode } from "react";
import type { HeroSection } from "@solise/site-types";

import {
  Backdrop,
  Heading,
  Icon,
  Image,
  Section,
  SIZES,
  Text,
} from "../blocks/index.ts";
import { useRenderState, useSectionPosition } from "../context.tsx";
import { backgroundVideo, stillImageId } from "../media.ts";
import { PrimaryAction } from "../shell/primary-action.tsx";

/**
 * The first impression: the headline, a supporting line, the site's primary
 * action (the same button as the header's) and the hero picture. A video's
 * poster is the picture (and see the background video below). When the
 * hero is the first visible section,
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
 *
 * A `cover` hero that is the page's first visible section, whose media is a
 * video with a poster, has a background video (ADR 0015): the poster is drawn
 * as the picture, and over it, under the scrim, the video, muted and
 * looping, with a pause and play button. Both stay `hidden` until the hero
 * video script has the video playing, after the page has loaded, and never
 * for reduced motion or data saving. Without the script the hero is its
 * poster and nothing moves. With `lively` motion the picture drifts slowly
 * as the page scrolls.
 */
export function Hero({
  section,
}: {
  readonly section: HeroSection;
}): ReactNode {
  const { site, page, context } = useRenderState();
  const priority = useSectionPosition()?.first ?? false;
  const video = priority ? backgroundVideo(site, page) : null;
  // Only a first-section cover drifts: it is what the page opens on.
  const parallax =
    priority && site.theme.motion === "lively" ? "motion-parallax" : undefined;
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
          <Image
            mediaId={imageId}
            priority={priority}
            fit="cover"
            className={parallax ?? ""}
          />
          {video === null ? null : (
            <video
              data-hero-video=""
              src={context.resolveVideo(video.id).src}
              muted={true}
              loop={true}
              playsInline={true}
              preload="none"
              hidden={true}
              aria-hidden="true"
              className={`absolute inset-0 -z-10 h-full w-full object-cover motion-reduce:hidden${parallax === undefined ? "" : ` ${parallax}`}`}
            />
          )}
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
          {video === null ? null : (
            // Filled and lettered like the scrim button, with its outline,
            // so it shows over any frame of the video (ADR 0013, 0015).
            <button
              type="button"
              data-video-toggle=""
              data-state="playing"
              hidden={true}
              aria-label="Pause the background video"
              className="absolute right-4 bottom-4 flex min-h-tap min-w-tap items-center justify-center rounded-full border border-on-scrim bg-on-scrim text-subheading text-scrim-solid focus-visible:outline-on-scrim"
            >
              <span>
                <Icon name="pause" filled={true} />
              </span>
              <span hidden={true}>
                <Icon name="play" filled={true} />
              </span>
            </button>
          )}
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
