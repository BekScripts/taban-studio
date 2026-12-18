import type { ReactNode } from "react";
import type { BookingSection } from "@solise/site-types";

import {
  Button,
  Heading,
  Icon,
  Section,
  Text,
  useTone,
} from "../blocks/index.ts";
import { bookingPanelDocument } from "../booking-panel.ts";
import { useRenderState } from "../context.tsx";
import { otherTone } from "../tones.ts";
import { Fill } from "../fill.tsx";
import { actionLabel } from "../labels.ts";

/**
 * Online booking through `business.booking_url`: a heading, an optional
 * intro, and the way in. A booking URL that is still a placeholder shows
 * its badge in preview and stops a publish.
 *
 * - `button`: a centred heading, intro and button that goes to the booking
 *   page.
 * - `embed`: a frame at least 600px tall that loads nothing by itself: it
 *   holds a panel, in the other tone, with a "Show the booking calendar"
 *   button, a plain link that loads the booking page into the same frame
 *   when the visitor follows it (ADR 0016). Under it, always, a link that
 *   opens the booking page in a new tab: a provider can refuse to be
 *   framed, and a frame is cramped on a phone. The frame is not sandboxed:
 *   a booking page needs its own scripts.
 */
export function Booking({
  section,
}: {
  readonly section: BookingSection;
}): ReactNode {
  const { site, context } = useRenderState();
  const { business } = site;
  const tone = otherTone(useTone());
  const button = section.layout === "button";
  return (
    <Section section={section}>
      <div
        className={
          button
            ? "mx-auto flex flex-col items-center gap-4 text-center md:w-2/3"
            : "flex flex-col items-start gap-4"
        }
      >
        <div
          className={
            button
              ? "flex flex-col items-center gap-3"
              : "flex flex-col gap-3 md:w-2/3"
          }
        >
          <Heading text={section.heading} />
          {section.intro == null ? null : (
            <Text value={section.intro} tone="lead" />
          )}
        </div>
        {/* A booking section without a booking URL is rejected by the site
            file rules; render nothing rather than a dead link. */}
        {business.booking_url == null ? null : (
          <Fill value={business.booking_url}>
            {(url) =>
              button ? (
                <Button href={url}>
                  {actionLabel("booking", business.kind)}
                </Button>
              ) : (
                <>
                  <iframe
                    srcDoc={bookingPanelDocument(
                      site,
                      url,
                      tone,
                      context.resolveFont,
                    )}
                    data-booking-frame=""
                    title={`Online booking for ${business.name}`}
                    className="min-h-embed w-full rounded-large border border-border"
                  />
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-tap min-w-tap items-center gap-2"
                  >
                    Open booking in a new tab
                    <Icon name="external-link" />
                  </a>
                </>
              )
            }
          </Fill>
        )}
      </div>
    </Section>
  );
}
