import type { ReactNode } from "react";
import type { Section as SiteSection } from "@solise/site-types";

import { Heading } from "./blocks/heading.tsx";
import { Section } from "./blocks/section.tsx";
import { SectionPositionContext, useRenderState } from "./context.tsx";

/**
 * A screen-reader heading for a section whose site file heading is absent
 * (only a gallery's is optional), so every section has one and the page
 * always has its `h1`.
 */
const UNTITLED: Readonly<Record<SiteSection["type"], string>> = {
  hero: "Introduction",
  services: "Services",
  about: "About",
  reviews: "Reviews",
  gallery: "Gallery",
  service_area_hours: "Service area and hours",
  cta_band: "Get in touch",
  quote_form: "Request a quote",
  booking: "Book online",
  faq: "Questions",
};

/**
 * A section type that has no component yet: its wrapper and heading only.
 * Tasks 1.3b and 1.3c replace each with the real section.
 */
function SectionStub({
  section,
}: {
  readonly section: SiteSection;
}): ReactNode {
  return (
    <Section section={section}>
      {section.heading == null ? (
        <Heading text={UNTITLED[section.type]} visuallyHidden={true} />
      ) : (
        <Heading text={section.heading} />
      )}
    </Section>
  );
}

/**
 * The page's visible sections, in order. A hidden section renders nothing.
 * The first visible one is marked as first, which makes its heading the
 * page's `h1` and its images load eagerly.
 */
export function PageSections(): ReactNode {
  const { page } = useRenderState();
  const visible = page.sections.filter((section) => section.hidden !== true);
  return visible.map((section, index) => (
    <SectionPositionContext
      key={section.id}
      value={{ id: section.id, first: index === 0 }}
    >
      <SectionStub section={section} />
    </SectionPositionContext>
  ));
}
