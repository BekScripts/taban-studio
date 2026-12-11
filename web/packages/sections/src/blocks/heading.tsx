import type { ReactNode } from "react";

import { useSectionPosition } from "../context.tsx";
import { Fill } from "../fill.tsx";
import type { Fillable } from "../placeholders.ts";
import { headingId } from "./section.tsx";

export interface HeadingProps {
  /** The heading text from the site file. */
  readonly text: Fillable<string>;
  /** Overrides the id. A section's main heading gets `<section id>-heading`. */
  readonly id?: string;
  /** A heading inside the section, one level below its main heading. */
  readonly sub?: boolean;
  /**
   * Keep the heading for screen readers and the outline, but do not show it:
   * for a section whose site file heading is optional and absent.
   */
  readonly visuallyHidden?: boolean;
}

const SIZES = {
  1: "text-display",
  2: "text-heading",
  3: "text-subheading",
} as const;

/**
 * A heading whose level comes from where its section sits: the first visible
 * section's main heading is the page's only `h1`, every other section's main
 * heading is an `h2`, and a `sub` heading is one level below its section's.
 * Sections never choose a level themselves, so heading order always holds.
 */
export function Heading({
  text,
  id,
  sub = false,
  visuallyHidden = false,
}: HeadingProps): ReactNode {
  const position = useSectionPosition();
  const main = position?.first ? 1 : 2;
  const level = sub ? ((main + 1) as 2 | 3) : main;
  const Tag = `h${String(level)}` as "h1" | "h2" | "h3";
  const ownId = id ?? (sub || !position ? undefined : headingId(position.id));
  return (
    <Tag id={ownId} className={visuallyHidden ? "sr-only" : SIZES[level]}>
      <Fill value={text}>{(value) => value}</Fill>
    </Tag>
  );
}
