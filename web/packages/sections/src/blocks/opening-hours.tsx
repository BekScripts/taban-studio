import { Fragment } from "react";
import type { ReactNode } from "react";
import type { OpeningHours } from "@solise/site-types";

import { Fill } from "../fill.tsx";
import { formatDay, WEEKDAYS } from "../format.ts";
import type { Fillable } from "../placeholders.ts";
import { Text } from "./text.tsx";

/**
 * The opening hours, Monday to Sunday, as a two-column list: the day, then
 * its times, one period to a line, so a day with a split shift lines up with
 * the rest. Then the hours note, if any. Used by the footer and the service
 * area and hours section.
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
          <dl className="grid grid-cols-label gap-x-5 gap-y-1">
            {WEEKDAYS.map(([day, name]) => (
              <Fragment key={day}>
                <dt>{name}</dt>
                <dd>
                  {formatDay(periods, day).map((line, index) => (
                    // A day's lines are fixed for a render.
                    <span key={index} className="block">
                      {line}
                    </span>
                  ))}
                </dd>
              </Fragment>
            ))}
          </dl>
          {note == null ? null : <Text value={note} tone="muted" />}
        </>
      )}
    </Fill>
  );
}
