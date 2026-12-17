import type { ReactNode } from "react";
import type { ServiceAreaHoursSection } from "@solise/site-types";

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
 * - `side_by_side`: two columns from `md:` up.
 * - `stacked`: one after the other.
 */
export function ServiceAreaHours({
  section,
}: {
  readonly section: ServiceAreaHoursSection;
}): ReactNode {
  const { business } = useRenderState().site;
  const areas = business.service_areas ?? [];
  return (
    <Section section={section}>
      <Heading text={section.heading} />
      <div
        className={
          section.layout === "side_by_side"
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
    </Section>
  );
}
