import type { ReactNode } from "react";

import { Button } from "../blocks/button.tsx";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { formatPhone, quoteHref } from "../format.ts";

/**
 * The site's main call to action, from `primary_action`: call (a `tel:`
 * link), quote (the first quote form, or `#quote`), or booking (the booking
 * URL). A phone number or booking URL that is still a placeholder shows its
 * badge in preview and stops a publish.
 */
export function PrimaryAction(): ReactNode {
  const { site, page } = useRenderState();
  const { business } = site;
  switch (site.primary_action) {
    case "call":
      return (
        <Fill value={business.phone}>
          {(phone) => (
            <Button href={`tel:${phone}`}>Call {formatPhone(phone)}</Button>
          )}
        </Fill>
      );
    case "quote":
      return <Button href={quoteHref(site, page)}>Get a quote</Button>;
    case "booking":
      // A booking site without a booking URL is rejected by the site file
      // rules; render nothing rather than a dead button.
      return business.booking_url == null ? null : (
        <Fill value={business.booking_url}>
          {(url) => <Button href={url}>Book online</Button>}
        </Fill>
      );
  }
}
