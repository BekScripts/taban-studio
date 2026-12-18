import type { ReactNode } from "react";
import type { OpeningHours } from "@solise/site-types";

import { Fill } from "../fill.tsx";
import { formatDay, WEEKDAYS } from "../format.ts";
import type { Fillable } from "../placeholders.ts";
import { Text } from "./text.tsx";

/**
 * The opening hours, Monday to Sunday: the day, then its times, one period
 * to a line. From `md:` it is a two-column list, so a day with a split shift
 * lines up with the rest. On phones each day is a row with its times at the
 * right, and where a narrow box (a card on a 320px phone) has no room for
 * both, the times drop under the day rather than run past the box's edge.
 * A period never breaks inside itself: "5:00 PM – 10:00 PM" stays on one
 * line, inside its box (`make check-reflow` measures both), and a day with
 * two periods shows them on two lines. Then the hours note, if any. Used by the footer,
 * the service area and hours section and the location section.
 */
export function OpeningHoursList({
  hours,
}: {
  readonly hours: Fillable<OpeningHours>;
}): ReactNode {
  return (
    <Fill value={hours}>
      {({ periods, note }) => (
        <>
          <dl className="flex flex-col gap-y-1 md:grid md:grid-cols-label md:gap-x-4">
            {WEEKDAYS.map(([day, name]) => (
              <div key={day} className="flex flex-wrap gap-x-4 md:contents">
                <dt>{name}</dt>
                <dd className="ml-auto text-right md:ml-0 md:text-left">
                  {formatDay(periods, day).map((line, index) => (
                    // A day's lines are fixed for a render.
                    <span
                      key={index}
                      data-period=""
                      className="block whitespace-nowrap"
                    >
                      {line}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
          {note == null ? null : <Text value={note} tone="muted" />}
        </>
      )}
    </Fill>
  );
}
