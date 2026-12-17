import { createElement } from "react";
import type { ReactNode } from "react";

import { ICONS } from "../icons/generated.ts";
import type { IconName } from "../icons/generated.ts";

export type { IconName };

export interface IconProps {
  /** Which icon: one of the names in `scripts/generate-icons.ts`. */
  readonly name: IconName;
  /** Fill the shape with the text colour as well as outlining it (a star). */
  readonly filled?: boolean;
  /** Extra classes, for example a colour. */
  readonly className?: string;
}

/**
 * A small line icon, drawn inline as SVG in the colour and size of the text
 * around it. Always decoration: it is hidden from screen readers, so the
 * text beside it must say what it stands for. No icon font, no script.
 */
export function Icon({
  name,
  filled = false,
  className,
}: IconProps): ReactNode {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={
        className
          ? `inline-block shrink-0 ${className}`
          : "inline-block shrink-0"
      }
    >
      {ICONS[name].map(([element, attributes], index) =>
        // An icon's shapes are fixed, so the index is a stable key.
        createElement(element, { key: index, ...attributes }),
      )}
    </svg>
  );
}
