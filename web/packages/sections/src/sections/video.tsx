import type { ReactNode } from "react";
import type { VideoLink, VideoSection } from "@solise/site-types";

import {
  Heading,
  Icon,
  Image,
  Section,
  SIZES,
  Text,
  VideoPlayer,
  VisuallyHidden,
} from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";

/** The providers a video link may go to. */
export type VideoProvider = "YouTube" | "Vimeo" | "Instagram" | "TikTok";

/**
 * The provider a video link goes to, by its host. The site file accepts
 * only these providers' documented addresses, so every link has one.
 */
export function providerName(url: string): VideoProvider {
  const host = new URL(url).hostname;
  if (host.endsWith("vimeo.com")) return "Vimeo";
  if (host.endsWith("instagram.com")) return "Instagram";
  if (host.endsWith("tiktok.com")) return "TikTok";
  return "YouTube";
}

/**
 * A YouTube, Vimeo, Instagram or TikTok video as its local poster under a
 * play button: one
 * plain link that opens the provider's page in a new tab. Nothing from the
 * provider loads on this page, before or after the tap.
 */
function ProviderLink({
  source,
  sizes,
}: {
  readonly source: VideoLink;
  readonly sizes: string;
}): ReactNode {
  const provider = providerName(source.url);
  return (
    <div className="flex flex-col gap-2">
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        data-video-link=""
        className="relative block min-h-tap min-w-tap overflow-hidden rounded-large"
      >
        <Image
          mediaId={source.poster_id}
          sizes={sizes}
          className="aspect-16/9 w-full object-cover"
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center"
        >
          <span className="flex items-center justify-center rounded-full bg-scrim-solid p-4 text-heading text-on-scrim">
            <Icon name="play" filled={true} />
          </span>
        </span>
        <VisuallyHidden>
          Play the video on {provider} (opens in a new tab)
        </VisuallyHidden>
      </a>
      <p
        aria-hidden="true"
        className="flex items-center gap-2 text-small text-muted-text"
      >
        Opens on {provider}
        <Icon name="external-link" />
      </p>
    </div>
  );
}

/** The section's video: its own file in a native player, or a provider link. */
function Player({
  section,
  sizes,
  posterWidth,
}: {
  readonly section: VideoSection;
  readonly sizes: string;
  readonly posterWidth: number;
}): ReactNode {
  const { site } = useRenderState();
  const { source } = section;
  if (source.kind === "link") {
    return <ProviderLink source={source} sizes={sizes} />;
  }
  const asset = site.media?.find(({ id }) => id === source.media_id);
  // The site file rules guarantee a video with a poster.
  if (asset?.kind !== "video") return null;
  return (
    <VideoPlayer
      asset={asset}
      posterWidth={posterWidth}
      className="h-auto w-full rounded-large"
    />
  );
}

/**
 * One featured video, which never plays by itself. A file from the site's
 * media plays in the browser's own player when the visitor presses play
 * (`preload="none"`, with its poster and any captions). A YouTube, Vimeo,
 * Instagram or TikTok link is the local poster with a play button, opening the provider's page
 * in a new tab: nothing from the provider loads here.
 *
 * - `wide`: the heading and text in a centred column, the video across the
 *   content width below them.
 * - `split`: the text beside the video from `md:` up, above it on phones.
 *
 * Without a heading the section keeps "Video" for screen readers only.
 */
export function Video({
  section,
}: {
  readonly section: VideoSection;
}): ReactNode {
  const intro = (
    <>
      {section.heading == null ? (
        <Heading text="Video" visuallyHidden={true} />
      ) : (
        <Heading text={section.heading} />
      )}
      {section.text == null ? null : <Text value={section.text} tone="lead" />}
    </>
  );

  if (section.layout === "split") {
    return (
      <Section section={section}>
        <div className="grid gap-6 md:grid-cols-2 md:items-center">
          <div className="flex flex-col gap-3">{intro}</div>
          <Player section={section} sizes={SIZES.half} posterWidth={800} />
        </div>
      </Section>
    );
  }

  return (
    <Section section={section}>
      <div className="mx-auto flex flex-col gap-3 md:w-2/3">{intro}</div>
      <div className="mt-6">
        <Player section={section} sizes={SIZES.full} posterWidth={1200} />
      </div>
    </Section>
  );
}
