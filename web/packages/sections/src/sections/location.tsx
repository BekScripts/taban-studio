import type { ReactNode } from "react";
import type { LocationSection } from "@solise/site-types";

import {
  AddressWithDirections,
  Heading,
  Icon,
  Image,
  OpeningHoursList,
  Section,
  SIZES,
  Text,
  useCardClasses,
} from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { formatPhone } from "../format.ts";

/**
 * The details a visitor needs to find the business: its address with a
 * "Get directions" button, its phone and its opening hours, then the
 * section's notes on parking, transit or access. Everything but the notes
 * comes from `business`.
 */
function Details({
  section,
  sideBySide,
}: {
  readonly section: LocationSection;
  /** Address and hours side by side from `md:` (the card). */
  readonly sideBySide: boolean;
}): ReactNode {
  const { business } = useRenderState().site;
  return (
    <div
      className={
        sideBySide ? "grid gap-5 md:grid-cols-2" : "flex flex-col gap-5"
      }
    >
      <div className="flex flex-col gap-3">
        <AddressWithDirections button={true} />
        <Fill value={business.phone}>
          {(phone) => (
            <a
              href={`tel:${phone}`}
              className="inline-flex min-h-tap min-w-tap items-center gap-2"
            >
              <Icon name="phone" />
              {formatPhone(phone)}
            </a>
          )}
        </Fill>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Icon name="clock" className="text-subheading text-primary" />
          <Heading text="Opening hours" sub={true} />
        </div>
        <OpeningHoursList hours={business.hours} />
      </div>
      {section.notes == null ? null : (
        <div className={sideBySide ? "md:col-span-2" : undefined}>
          <Text value={section.notes} tone="muted" />
        </div>
      )}
    </div>
  );
}

/**
 * Where the business is and how to get there, for a business customers
 * visit. The site file rules require `business.address` wherever this
 * section is used.
 *
 * - `split`: the details beside a storefront photo from `md:` up, the photo
 *   below them on phones. Without a photo, the details in a centred column.
 * - `card`: the details on one centred card in the other tone, the address
 *   and hours side by side from `md:` up. Never a photo.
 *
 * Without a heading the section keeps "Find us" for screen readers only.
 */
export function Location({
  section,
}: {
  readonly section: LocationSection;
}): ReactNode {
  const card = useCardClasses();
  const heading = (
    <div className="flex flex-col gap-3">
      {section.heading == null ? (
        <Heading text="Find us" visuallyHidden={true} />
      ) : (
        <Heading text={section.heading} />
      )}
      {section.intro == null ? null : (
        <Text value={section.intro} tone="lead" />
      )}
    </div>
  );

  if (section.layout === "card") {
    return (
      <Section section={section}>
        <div className="mx-auto flex flex-col gap-5 md:w-2/3 lg:w-1/2">
          {heading}
          <div data-location-card="" className={`p-5 md:p-7 ${card}`}>
            <Details section={section} sideBySide={true} />
          </div>
        </div>
      </Section>
    );
  }

  if (section.image_id == null) {
    return (
      <Section section={section}>
        <div className="mx-auto flex flex-col gap-5 md:w-2/3">
          {heading}
          <Details section={section} sideBySide={false} />
        </div>
      </Section>
    );
  }

  return (
    <Section section={section}>
      <div className="grid gap-6 md:grid-cols-2 md:items-center">
        <div className="flex flex-col gap-5">
          {heading}
          <Details section={section} sideBySide={false} />
        </div>
        <Image
          mediaId={section.image_id}
          sizes={SIZES.half}
          className="aspect-4/3 w-full rounded-large object-cover"
        />
      </div>
    </Section>
  );
}
