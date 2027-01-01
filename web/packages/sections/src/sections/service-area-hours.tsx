import type { ReactNode } from "react";
import type { ServiceAreaHoursSection } from "@taban/site-types";

import {
  Heading,
  Icon,
  OpeningHoursList,
  Section,
  ServiceAreaList,
} from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";

/**
 * Where and when the business works: the service areas from the business
 * details (left out when there are none) and the opening hours, formatted
 * as in the footer.
 *
 * - `side_by_side`: two columns from `md:` up. With no areas to show there is
 *   nothing for the second column, so it is drawn as `stacked`.
 * - `stacked`: one after the other, in a centred half-width column.
 */
export function ServiceAreaHours({
  section,
}: {
  readonly section: ServiceAreaHoursSection;
}): ReactNode {
  const { business } = useRenderState().site;
  // Customers come to a business that serves at_location, so it has no
  // areas to list, whatever the file holds.
  const areas =
    business.serves === "at_location" ? [] : (business.service_areas ?? []);
  const sideBySide = section.layout === "side_by_side" && areas.length > 0;
  return (
    <Section section={section}>
      <div className={sideBySide ? undefined : "mx-auto md:w-1/2"}>
        <Heading text={section.heading} />
        <div
          className={
            sideBySide
              ? "mt-5 grid gap-6 md:grid-cols-2"
              : "mt-5 flex flex-col gap-6"
          }
        >
          {areas.length === 0 ? null : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <Icon name="map-pin" className="text-subheading text-primary" />
                <Heading text="Service areas" sub={true} />
              </div>
              <ServiceAreaList areas={areas} />
            </div>
          )}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Icon name="clock" className="text-subheading text-primary" />
              <Heading text="Opening hours" sub={true} />
            </div>
            <OpeningHoursList hours={business.hours} />
          </div>
        </div>
      </div>
    </Section>
  );
}
