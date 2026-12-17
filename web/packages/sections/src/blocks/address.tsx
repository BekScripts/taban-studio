import type { ReactNode } from "react";
import type { PostalAddress } from "@solise/site-types";

import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { directionsHref } from "../format.ts";
import { Button } from "./button.tsx";
import { Icon } from "./icon.tsx";

const LINK =
  "inline-flex min-h-tap min-w-tap items-center gap-2 underline-offset-2";

/** A street address, with a pin. */
export function AddressLines({
  address,
}: {
  readonly address: PostalAddress;
}): ReactNode {
  return (
    <address className="flex items-start gap-2 not-italic">
      <Icon name="map-pin" className="mt-1" />
      <span>
        {address.street}
        <br />
        {address.city}, {address.region} {address.postal_code}
      </span>
    </address>
  );
}

/**
 * The business's address and a "Get directions" link to a maps search for
 * it (or to its own `maps_url`), opened in a new tab. A placeholder address
 * shows its badge and no link. Only for a business customers visit: the
 * footer and the location section never call it for one that serves
 * on_site, whose address is kept in the file but never shown.
 *
 * `button` draws the link as a full-width secondary button (the location
 * section); otherwise it is a text link (the footer).
 */
export function AddressWithDirections({
  button = false,
}: {
  readonly button?: boolean;
}): ReactNode {
  const { business } = useRenderState().site;
  // A business that only goes to its customers keeps its address in the
  // file but never shows it: many tradespeople work from home.
  if (business.address == null || business.serves === "on_site") return null;
  return (
    <Fill value={business.address}>
      {(address) => {
        const href = directionsHref(address, business.maps_url);
        return (
          <div className="flex flex-col items-start gap-2">
            <AddressLines address={address} />
            {button ? (
              <Button
                href={href}
                variant="secondary"
                full={true}
                external={true}
              >
                Get directions
              </Button>
            ) : (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                data-directions=""
                className={LINK}
              >
                Get directions
                <Icon name="external-link" className="text-small" />
              </a>
            )}
          </div>
        );
      }}
    </Fill>
  );
}
