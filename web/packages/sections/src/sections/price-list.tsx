import type { ReactNode } from "react";
import type { PriceGroup, PriceListSection } from "@taban/site-types";

import {
  cardGrid,
  Heading,
  Section,
  Text,
  useCardClasses,
} from "../blocks/index.ts";
import { useInPageTarget } from "../links.ts";

/** The anchor of a group, so the links at the top can jump to it. */
function groupId(sectionId: string, index: number): string {
  return `${sectionId}-group-${String(index + 1)}`;
}

/**
 * A group's items. Each item's first line is its name, a dotted leader and
 * its price. The name may wrap onto more lines; the price never shrinks or
 * wraps, so it stays at the right edge however long the name. Below it, the
 * duration and the description. Nothing is truncated or clamped.
 */
function Items({
  group,
  twoColumns,
}: {
  readonly group: PriceGroup;
  /** Two columns from `lg:` (the columns layout). */
  readonly twoColumns: boolean;
}): ReactNode {
  return (
    <ul
      className={
        twoColumns
          ? "grid gap-x-7 gap-y-5 lg:grid-cols-2"
          : "flex flex-col gap-5"
      }
    >
      {group.items.map((item, index) => (
        // The list is fixed for a render, so the index is a stable key.
        <li key={index} data-price-item="" className="flex flex-col gap-1">
          <div className="flex items-baseline gap-2">
            <strong className="min-w-0">
              <Text value={item.name} as="span" />
            </strong>
            <span
              aria-hidden="true"
              className="min-w-4 flex-1 border-b-2 border-dotted border-border"
            />
            <strong data-price="" className="shrink-0 whitespace-nowrap">
              <Text value={item.price} as="span" />
            </strong>
          </div>
          {item.duration == null ? null : (
            <Text value={item.duration} tone="muted" />
          )}
          {item.description == null ? null : (
            <Text value={item.description} tone="muted" />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A menu or price list. Every price is a fact supplied by the business;
 * a missing one is a placeholder, shown as a badge in preview and refused in
 * publish.
 *
 * With more than one group, a row of links at the top jumps to each group:
 * plain anchors that wrap onto more lines, never a scrolling row.
 *
 * - `columns`: each group's name and note, then its items in one column on
 *   phones and two from `lg:`.
 * - `cards`: a card per group in the card grid, its items in one column.
 *
 * Without a heading the section keeps "Prices" for screen readers only.
 */
export function PriceList({
  section,
}: {
  readonly section: PriceListSection;
}): ReactNode {
  const inPageTarget = useInPageTarget();
  const card = useCardClasses();
  const cards = section.layout === "cards";
  const columns = cardGrid(section.groups.length);
  return (
    <Section section={section}>
      <div className="flex flex-col gap-3 md:w-2/3">
        {section.heading == null ? (
          <Heading text="Prices" visuallyHidden={true} />
        ) : (
          <Heading text={section.heading} />
        )}
        {section.intro == null ? null : (
          <Text value={section.intro} tone="lead" />
        )}
      </div>
      {section.groups.length < 2 ? null : (
        <ul data-group-links="" className="mt-5 flex flex-wrap gap-2">
          {section.groups.map((group, index) => (
            <li key={index}>
              <a
                href={`#${groupId(section.id, index)}`}
                target={inPageTarget}
                className="inline-flex min-h-tap min-w-tap items-center rounded-button border border-border px-4 no-underline hover:underline"
              >
                <Text value={group.name} as="span" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {cards ? (
        <ul data-cards="" className={`mt-6 ${columns.list}`}>
          {section.groups.map((group, index) => (
            <li
              key={index}
              id={groupId(section.id, index)}
              className={`flex flex-col gap-4 p-5 ${card} ${columns.item(index)}`.trim()}
            >
              <GroupHeading group={group} />
              <Items group={group} twoColumns={false} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-6 flex flex-col gap-7">
          {section.groups.map((group, index) => (
            <div
              key={index}
              id={groupId(section.id, index)}
              className="flex flex-col gap-4"
            >
              <GroupHeading group={group} />
              <Items group={group} twoColumns={true} />
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function GroupHeading({ group }: { readonly group: PriceGroup }): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <Heading text={group.name} sub={true} />
      {group.note == null ? null : <Text value={group.note} tone="muted" />}
    </div>
  );
}
