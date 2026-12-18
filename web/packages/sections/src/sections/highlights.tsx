import type { ReactNode } from "react";
import type { HighlightsSection } from "@solise/site-types";

import {
  cardGrid,
  Heading,
  Icon,
  Section,
  Text,
  useCardClasses,
} from "../blocks/index.ts";

/** The icon for an item that names none. */
const DEFAULT_ICON = "check";

/**
 * Three to six short reasons to choose the business, each a fact the
 * business supplied. The heading is optional; without one the section keeps
 * a heading for screen readers only.
 *
 * - `strip`: one compact row of icon and label pairs, two to a row on
 *   phones. No detail text. Suits the spot right under the hero.
 * - `cards`: a card per item with its icon, label and detail, in the usual
 *   card grid.
 *
 * The component adds nothing of its own: no counts, no claims, no default
 * text. A label or detail that is still a placeholder shows its badge in
 * preview and stops a publish.
 */
export function Highlights({
  section,
}: {
  readonly section: HighlightsSection;
}): ReactNode {
  const card = useCardClasses();
  const strip = section.layout === "strip";
  const columns = cardGrid(section.items.length, [4]);
  const titled = section.heading != null;
  return (
    <Section section={section} compact={strip}>
      {section.heading == null ? (
        <Heading text="Highlights" visuallyHidden={true} />
      ) : strip ? (
        <div className="text-center">
          <Heading text={section.heading} />
        </div>
      ) : (
        <Heading text={section.heading} />
      )}
      {strip ? (
        <ul
          className={`grid grid-cols-2 gap-4 md:flex md:flex-wrap md:justify-center md:gap-x-6${titled ? " mt-5" : ""}`}
        >
          {section.items.map((item, index) => (
            // The list is fixed for a render, so the index is a stable key.
            <li key={index} className="flex items-start gap-2">
              <Icon
                name={item.icon ?? DEFAULT_ICON}
                className="mt-1 text-lead text-primary"
              />
              <Text value={item.label} as="span" />
            </li>
          ))}
        </ul>
      ) : (
        <ul data-cards="" className={`${columns.list}${titled ? " mt-6" : ""}`}>
          {section.items.map((item, index) => (
            <li
              key={index}
              className={`flex flex-col gap-3 p-5 ${card} ${columns.item(index)}`.trim()}
            >
              <Icon
                name={item.icon ?? DEFAULT_ICON}
                className="text-heading text-primary"
              />
              <Heading text={item.label} sub={true} />
              {item.detail == null ? null : <Text value={item.detail} />}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
