import type { ReactNode } from "react";

/** The id a section's main heading carries, and its `aria-labelledby`. */
export function headingId(sectionId: string): string {
  return `${sectionId}-heading`;
}

/**
 * The colour a section is drawn on. `primary` sets its text to `on_primary`,
 * the only checked pair on the primary colour.
 */
export type SectionTone = "background" | "surface" | "primary";

const TONES: Readonly<Record<SectionTone, string>> = {
  background: "",
  surface: "bg-surface",
  primary: "bg-primary text-on-primary",
};

export interface SectionProps {
  /** The section from the site file; its id becomes the element's id. */
  readonly section: { readonly id: string };
  /** The section's colour. Defaults to the page background. */
  readonly tone?: SectionTone;
  /**
   * Leave out the vertical spacing and the content width, for a child that
   * fills the section edge to edge and sets its own (a full-width backdrop).
   */
  readonly bleed?: boolean;
  readonly children: ReactNode;
}

/**
 * The outer wrapper of every section: vertical spacing, the theme's content
 * width, and its tone. Labelled by its heading.
 */
export function Section({
  section,
  tone = "background",
  bleed = false,
  children,
}: SectionProps): ReactNode {
  const classes = [TONES[tone], bleed ? "" : "py-6 md:py-7"]
    .filter(Boolean)
    .join(" ");
  return (
    <section
      id={section.id}
      aria-labelledby={headingId(section.id)}
      className={classes || undefined}
    >
      {bleed ? (
        children
      ) : (
        <div className="mx-auto max-w-content px-4">{children}</div>
      )}
    </section>
  );
}
