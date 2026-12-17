/**
 * Each section type's two layouts, and a copy of a site file with every
 * section switched to its other one: how the tests and the preview reach
 * the second layout without a second sample file. Not exported by the
 * package.
 */
import type { Section, SiteFile } from "@solise/site-types";

type Layouts = {
  readonly [T in Section["type"]]: readonly [
    Extract<Section, { type: T }>["layout"],
    Extract<Section, { type: T }>["layout"],
  ];
};

/** The layouts the schema declares for each section type. */
export const LAYOUTS: Layouts = {
  hero: ["centered", "split"],
  services: ["grid", "list"],
  about: ["split", "stacked"],
  reviews: ["carousel", "grid"],
  gallery: ["grid", "masonry"],
  service_area_hours: ["side_by_side", "stacked"],
  cta_band: ["full_width", "inset"],
  quote_form: ["split", "centered"],
  booking: ["embed", "button"],
  faq: ["accordion", "two_column"],
};

/** A deep copy of the site file with every section in its other layout. */
export function withOtherLayouts(site: SiteFile): SiteFile {
  const copy = structuredClone(site);
  for (const page of copy.pages) {
    for (const section of page.sections) {
      const [first, second]: readonly string[] = LAYOUTS[section.type];
      // Assigning through Object.assign: TypeScript cannot narrow the
      // section union by a layout read from the table.
      Object.assign(section, {
        layout: section.layout === first ? second : first,
      });
    }
  }
  return copy;
}
