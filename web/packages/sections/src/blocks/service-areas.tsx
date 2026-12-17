import type { ReactNode } from "react";

import type { Fillable } from "../placeholders.ts";
import { Icon } from "./icon.tsx";
import { Text } from "./text.tsx";

/**
 * The places the business works, in the site file's order. Used by the
 * footer and the service area and hours section; each leaves it out when
 * the list is empty.
 */
export function ServiceAreaList({
  areas,
}: {
  readonly areas: readonly Fillable<string>[];
}): ReactNode {
  return (
    <ul className="flex flex-col gap-1">
      {areas.map((area, index) => (
        // The list is fixed for a render, so the index is a stable key.
        <li key={index} className="flex items-start gap-2">
          <Icon name="map-pin" className="mt-1 text-muted-text" />
          <Text value={area} as="span" />
        </li>
      ))}
    </ul>
  );
}
