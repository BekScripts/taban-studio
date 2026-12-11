import type { ReactNode } from "react";

/** The id a section's main heading carries, and its `aria-labelledby`. */
export function headingId(sectionId: string): string {
  return `${sectionId}-heading`;
}

export interface SectionProps {
  /** The section from the site file; its id becomes the element's id. */
  readonly section: { readonly id: string };
  /** Draw the section on the theme's surface colour. */
  readonly surface?: boolean;
  readonly children: ReactNode;
}

/**
 * The outer wrapper of every section: vertical spacing, the theme's content
 * width, and an optional surface background. Labelled by its heading.
 */
export function Section({
  section,
  surface = false,
  children,
}: SectionProps): ReactNode {
  return (
    <section
      id={section.id}
      aria-labelledby={headingId(section.id)}
      className={surface ? "bg-surface py-6 md:py-7" : "py-6 md:py-7"}
    >
      <div className="mx-auto max-w-content px-4">{children}</div>
    </section>
  );
}
