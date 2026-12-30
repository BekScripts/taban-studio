import type { ReactNode } from "react";

import { Button } from "../blocks/button.tsx";
import { Icon } from "../blocks/icon.tsx";
import type { ButtonVariant } from "../blocks/button.tsx";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { formatPhone } from "../format.ts";
import { actionLabel } from "../labels.ts";
import { useQuoteLink } from "../links.ts";

/**
 * The site's main call to action, from `primary_action`: call (a `tel:`
 * link), quote (the first quote form, or `#quote`), booking (the booking
 * URL) or order (the order URL). Its words come from `actionLabel`, by the
 * kind of business. A phone number, booking or order URL that is still a
 * placeholder shows its badge in preview and stops a publish. The header, the hero, the call to
 * action band and the action bar on phones all show it, so they always go to
 * the same place.
 */
export function PrimaryAction({
  variant = "primary",
  full = false,
}: {
  /** `inverse` on a primary-colour background; `scrim` over a cover photo. */
  readonly variant?: ButtonVariant;
  /** As wide as its container: the action bar on phones. */
  readonly full?: boolean;
}): ReactNode {
  const { site } = useRenderState();
  const quote = useQuoteLink();
  const { business } = site;
  switch (site.primary_action) {
    case "call":
      return (
        <Fill value={business.phone}>
          {(phone) => (
            <Button href={`tel:${phone}`} variant={variant} full={full}>
              <Icon name="phone" />
              Call {formatPhone(phone)}
            </Button>
          )}
        </Fill>
      );
    case "quote":
      return (
        <Button
          href={quote.href}
          target={quote.target}
          variant={variant}
          full={full}
        >
          {actionLabel("quote", business.kind)}
        </Button>
      );
    case "booking":
      // A booking site without a booking URL is rejected by the site file
      // rules; render nothing rather than a dead button.
      return business.booking_url == null ? null : (
        <Fill value={business.booking_url}>
          {(url) => (
            <Button href={url} variant={variant} full={full}>
              {actionLabel("booking", business.kind)}
            </Button>
          )}
        </Fill>
      );
    case "order":
      // An order site without an order URL is rejected by the site file
      // rules; render nothing rather than a dead button.
      return business.order_url == null ? null : (
        <Fill value={business.order_url}>
          {(url) => (
            <Button href={url} variant={variant} full={full}>
              {actionLabel("order", business.kind)}
            </Button>
          )}
        </Fill>
      );
  }
}
