import type { ReactNode } from "react";

import { useRenderState, useSectionPosition } from "../context.tsx";
import { otherTone } from "../tones.ts";
import type { Tone } from "../tones.ts";

/** The id a section's main heading carries, and its `aria-labelledby`. */
export function headingId(sectionId: string): string {
  return `${sectionId}-heading`;
}

/**
 * A band's own treatment, for the one section type that does not take its
 * tone from its position (the call to action band). `primary` fills it with
 * the primary colour and sets its text to `on_primary`, the only checked
 * pair on that colour; `plain` leaves it on the page background.
 */
export type SectionBand = "primary" | "plain";

const FILLS: Readonly<Record<Tone, string>> = {
  background: "bg-background",
  surface: "bg-surface",
};

export interface SectionProps {
  /** The section from the site file; its id becomes the element's id. */
  readonly section: { readonly id: string };
  /**
   * Only for a band that keeps its own treatment. Every other section
   * leaves this out and is drawn on the tone its position gives it.
   */
  readonly band?: SectionBand;
  /**
   * Leave out the vertical spacing and the content width, for a child that
   * fills the section edge to edge and sets its own (a full-width backdrop).
   */
  readonly bleed?: boolean;
  /**
   * Less space above and below than a full section: for a strip that sits
   * between two sections and should not read as one of its own size.
   */
  readonly compact?: boolean;
  readonly children: ReactNode;
}

/**
 * The tone of the section being drawn: the background or the surface, by
 * its position on the page. Outside a section it is the background.
 */
export function useTone(): Tone {
  return useSectionPosition()?.tone ?? "background";
}

/**
 * The classes of a card in the section being drawn: rounded, bordered,
 * lifted by the theme's shadow, and filled with the tone its section is not
 * on, so it always reads as a card.
 */
export function useCardClasses(): string {
  return `rounded-large border border-border shadow-card ${FILLS[otherTone(useTone())]}`;
}

/**
 * The motion class for the section being drawn: `motion-subtle` or
 * `motion-lively` from `theme.motion`, or nothing for `none`, for the page's
 * first visible section (it is on the first screen), and outside a page.
 */
export function useMotionClass(): string | undefined {
  const { site } = useRenderState();
  const position = useSectionPosition();
  const motion = site.theme.motion ?? "none";
  if (motion === "none" || position === null || position.first) {
    return undefined;
  }
  return `motion-${motion}`;
}

/**
 * The outer wrapper of every section: vertical spacing, the theme's content
 * width, and its tone. Labelled by its heading. The tone comes from where
 * the section sits on the page, never from the section. With motion on, the
 * content wrapper carries the motion class, so its blocks and cards ease in
 * as they scroll into view; a `bleed` section has no wrapper and no motion.
 */
export function Section({
  section,
  band,
  bleed = false,
  compact = false,
  children,
}: SectionProps): ReactNode {
  const tone = useTone();
  const motion = useMotionClass();
  const fill =
    band === "primary"
      ? "bg-primary text-on-primary"
      : band === "plain"
        ? ""
        : FILLS[tone];
  const space = bleed ? "" : compact ? "py-5" : "py-section";
  const classes = [fill, space].filter(Boolean).join(" ");
  return (
    <section
      id={section.id}
      aria-labelledby={headingId(section.id)}
      data-tone={band === undefined ? tone : "band"}
      className={classes || undefined}
    >
      {bleed ? (
        children
      ) : (
        <div
          className={
            motion === undefined
              ? "mx-auto max-w-content px-4"
              : `mx-auto max-w-content px-4 ${motion}`
          }
        >
          {children}
        </div>
      )}
    </section>
  );
}
