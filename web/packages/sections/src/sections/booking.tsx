import type { ReactNode } from "react";
import type { BookingSection } from "@solise/site-types";

import { Button, Heading, Icon, Section, Text } from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { actionLabel } from "../labels.ts";

/**
 * Online booking through `business.booking_url`: a heading, an optional
 * intro, and the way in. A booking URL that is still a placeholder shows
 * its badge in preview and stops a publish.
 *
 * - `button`: a centred heading, intro and button that goes to the booking
 *   page.
 * - `embed`: the booking page in a frame at least 600px tall, and under it,
 *   always, a link that opens the booking page in a new tab. A provider can
 *   refuse to be framed, and a frame is cramped on a phone, so the link is
 *   never left out. The frame is not sandboxed: a booking page needs its own
 *   scripts.
 */
export function Booking({
  section,
}: {
  readonly section: BookingSection;
}): ReactNode {
  const { business } = useRenderState().site;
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
                    src={url}
                    title={`Online booking for ${business.name}`}
                    loading="lazy"
                    className="min-h-embed w-full rounded-large border border-border bg-background"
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
