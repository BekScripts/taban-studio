import type { ReactNode } from "react";
import type { ServiceItem, ServicesSection } from "@taban/site-types";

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
 * - `tiles`: compact cards for many short services, each with its icon (or
 *   a tick, unless every service has one), its name and its description in
 *   small text, shown in full, all left-aligned. On phones two to a row, or
 *   one when any description is over 60 characters; three from `md:`, four
 *   from `lg:` with eight or more. On phones no word is cut: a tile whose
 *   longest word does not fit beside its neighbour takes a row of its own,
 *   and a tile alone in its row fills it (`tile-words`). From `md:` a short
 *   last row is centred. The tiles in a row are all as tall as the tallest.
 *   No pictures.
 *
 * In the grid, a card shows its service's icon above the name when every
 * service has an icon and none has a picture.
 */
/** From this many services, tiles take a fourth column on wide screens. */
const MANY_TILES = 8;

/**
 * A description longer than this reads poorly in a phone's two narrow tile
 * columns (two or three words a line), so the tiles go to one column there.
 */
const LONG_TILE_TEXT = 60;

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
  const longText = section.items.some(
    (item) =>
      typeof item.description === "string" &&
      item.description.length > LONG_TILE_TEXT,
  );
  const gridIcons =
    listIcons && section.items.every((item) => item.image_id == null);
  return (
    <Section section={section}>
      <div
        className={section.layout === "list" ? "mx-auto md:w-2/3" : undefined}
      >
        <div className="flex flex-col gap-3 md:w-2/3">
          <Heading text={section.heading} />
          {section.intro == null ? null : (
            <Text value={section.intro} tone="lead" />
          )}
        </div>
        {section.layout === "tiles" ? (
          <ul
            data-cards=""
            className={`mt-6 tiles ${longText ? "tiles-1" : "tiles-2"} md:tiles-3${section.items.length >= MANY_TILES ? " lg:tiles-4" : ""}`}
          >
            {section.items.map((item, index) => (
              <li
                key={index}
                className={`tile tile-words flex flex-col items-start gap-2 p-4 ${card}`}
              >
                <Icon
                  name={listIcons && item.icon != null ? item.icon : "check"}
                  className="text-heading text-primary"
                />
                <ServiceText item={item} small={true} />
              </li>
            ))}
          </ul>
        ) : grid ? (
          <ul data-cards="" className={`mt-6 ${columns.list}`}>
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
          <ul
            data-cards=""
            className="mt-6 divide-y divide-border border-y border-border"
          >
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

function ServiceText({
  item,
  small = false,
}: {
  readonly item: ServiceItem;
  /** The tiles layout: the description in small text, shown in full. */
  readonly small?: boolean;
}): ReactNode {
  return (
    <>
      <Heading text={item.name} sub={true} />
      {item.description == null ? null : (
        <Text value={item.description} tone={small ? "muted" : "body"} />
      )}
    </>
  );
}
