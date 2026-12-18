/**
 * Each section type's layouts, and copies of a site file with every section
 * moved on to another of its layouts: how the tests, the preview and the
 * catalog reach every layout without more sample files. Not exported by the
 * package.
 */
import type { Section, SiteFile } from "@solise/site-types";

type Layouts = {
  readonly [T in Section["type"]]: readonly Extract<
    Section,
    { type: T }
  >["layout"][];
};

/** The layouts the schema declares for each section type, in its order. */
export const LAYOUTS: Layouts = {
  hero: ["centered", "split", "cover"],
  highlights: ["strip", "cards"],
  services: ["grid", "list", "tiles"],
  about: ["split", "stacked", "overlap"],
  reviews: ["carousel", "grid", "featured"],
  gallery: ["grid", "masonry"],
  service_area_hours: ["side_by_side", "stacked"],
  cta_band: ["full_width", "inset", "split"],
  quote_form: ["split", "centered"],
  booking: ["embed", "button"],
  faq: ["accordion", "two_column"],
  location: ["split", "card"],
  price_list: ["columns", "cards"],
  team: ["grid", "list"],
  video: ["wide", "split"],
  before_after: ["wipe", "side_by_side"],
};

/** The most layouts any section type has. */
export const MOST_LAYOUTS = Math.max(
  ...Object.values(LAYOUTS).map((layouts) => layouts.length),
);

/**
 * A deep copy of the site file with every section moved `steps` layouts on
 * in its type's list, wrapping round. One step gives each section its next
 * layout; `MOST_LAYOUTS - 1` copies, one per step, reach every layout.
 */
export function withLayoutsShifted(site: SiteFile, steps: number): SiteFile {
  const copy = structuredClone(site);
  for (const page of copy.pages) {
    for (const section of page.sections) {
      const layouts: readonly string[] = LAYOUTS[section.type];
      const at = layouts.indexOf(section.layout);
      // Assigning through Object.assign: TypeScript cannot narrow the
      // section union by a layout read from the table.
      Object.assign(section, {
        layout: layouts[(at + steps) % layouts.length],
      });
    }
  }
  return copy;
}

/** A deep copy of the site file with every section in its next layout. */
export function withOtherLayouts(site: SiteFile): SiteFile {
  return withLayoutsShifted(site, 1);
}
