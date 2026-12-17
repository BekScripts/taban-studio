import type { ReactNode } from "react";
import type { ServiceItem, ServicesSection } from "@solise/site-types";

import { Heading, Icon, Image, Section, SIZES, Text } from "../blocks/index.ts";

/**
 * What the business does: a heading, an optional intro, and the services in
 * the site file's order, each with its name and description.
 *
 * - `grid`: cards on the surface colour, one column on phones and two from
 *   `md:` up. Images top the cards only when every service has one;
 *   otherwise every card is text only, so no card is left mostly empty
 *   beside a taller one with a picture.
 * - `list`: a list with dividers and a tick beside each service, text only.
 */
export function Services({
  section,
}: {
  readonly section: ServicesSection;
}): ReactNode {
  const grid = section.layout === "grid";
  const withImages = section.items.every((item) => item.image_id != null);
  return (
    <Section section={section} tone={grid ? "surface" : "background"}>
      <div className="flex flex-col gap-3 md:w-2/3">
        <Heading text={section.heading} />
        {section.intro == null ? null : (
          <Text value={section.intro} tone="lead" />
        )}
      </div>
      {grid ? (
        <ul className="mt-6 grid gap-5 md:grid-cols-2">
          {section.items.map((item, index) => (
            // The list is fixed for a render, so the index is a stable key.
            <li
              key={index}
              className="lift flex flex-col gap-3 rounded-large border border-border bg-background p-5 shadow-card"
            >
              {!withImages || item.image_id == null ? null : (
                <Image
                  mediaId={item.image_id}
                  sizes={SIZES.half}
                  className="aspect-3/2 w-full rounded-small object-cover"
                />
              )}
              <ServiceText item={item} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {section.items.map((item, index) => (
            <li key={index} className="flex items-start gap-3 py-5">
              <Icon
                name="check"
                className="mt-1 text-subheading text-primary"
              />
              <div className="flex flex-col gap-2">
                <ServiceText item={item} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function ServiceText({ item }: { readonly item: ServiceItem }): ReactNode {
  return (
    <>
      <Heading text={item.name} sub={true} />
      {item.description == null ? null : <Text value={item.description} />}
    </>
  );
}
