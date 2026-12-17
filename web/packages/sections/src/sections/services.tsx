import type { ReactNode } from "react";
import type { ServiceItem, ServicesSection } from "@solise/site-types";

import {
  cardGrid,
  Heading,
  Icon,
  Image,
  Section,
  SIZES,
  Text,
  useCardClasses,
} from "../blocks/index.ts";

/**
 * What the business does: a heading, an optional intro, and the services in
 * the site file's order, each with its name and description.
 *
 * - `grid`: cards on the surface colour, one column on phones and two from
 *   `md:` up. Images top the cards only when every service has one;
 *   otherwise every card is text only, so no card is left mostly empty
 *   beside a taller one with a picture.
 * - `list`: a list with dividers and a tick beside each service, or each
 *   service's own icon when every one has one. No pictures.
 *
 * In the grid, a card shows its service's icon above the name when every
 * service has an icon and none has a picture.
 */
export function Services({
  section,
}: {
  readonly section: ServicesSection;
}): ReactNode {
  const grid = section.layout === "grid";
  const card = useCardClasses();
  // Two rows of two read better than three and one.
  const columns = cardGrid(section.items.length, [4]);
  const withImages = section.items.every((item) => item.image_id != null);
  // Icons are all or none too. The list shows no pictures, so an icon on
  // every service is enough there. In the grid a picture on any service
  // wins: a grid of cards never mixes pictures, icons and bare text.
  const listIcons = section.items.every((item) => item.icon != null);
  const gridIcons =
    listIcons && section.items.every((item) => item.image_id == null);
  return (
    <Section section={section}>
      <div className={grid ? undefined : "mx-auto md:w-2/3"}>
        <div className="flex flex-col gap-3 md:w-2/3">
          <Heading text={section.heading} />
          {section.intro == null ? null : (
            <Text value={section.intro} tone="lead" />
          )}
        </div>
        {grid ? (
          <ul className={`mt-6 ${columns.list}`}>
            {section.items.map((item, index) => (
              // The list is fixed for a render, so the index is a stable key.
              <li
                key={index}
                className={`lift flex flex-col gap-3 p-5 ${card} ${columns.item(index)}`}
              >
                {!withImages || item.image_id == null ? null : (
                  <Image
                    mediaId={item.image_id}
                    sizes={SIZES.half}
                    className="aspect-3/2 w-full rounded-small object-cover"
                  />
                )}
                {!gridIcons || item.icon == null ? null : (
                  <Icon
                    name={item.icon}
                    className="text-heading text-primary"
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
                  name={listIcons && item.icon != null ? item.icon : "check"}
                  className="mt-1 text-subheading text-primary"
                />
                <div className="flex flex-col gap-2">
                  <ServiceText item={item} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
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
