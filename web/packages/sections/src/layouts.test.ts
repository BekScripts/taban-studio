import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  LAYOUTS,
  MOST_LAYOUTS,
  withLayoutsShifted,
  withOtherLayouts,
} from "./layouts.ts";
import { loadSample } from "./testing.tsx";

interface SchemaDefinition {
  readonly properties?: {
    readonly type?: { readonly const?: string };
    readonly layout?: { readonly enum?: readonly string[] };
  };
}

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const schema = JSON.parse(
  readFileSync(join(root, "contracts/site-file.schema.json"), "utf8"),
) as { readonly $defs: Readonly<Record<string, SchemaDefinition>> };

/** Each section type's layouts, as the site file schema declares them. */
const declared = Object.fromEntries(
  Object.values(schema.$defs).flatMap((definition) => {
    const type = definition.properties?.type?.const;
    const layouts = definition.properties?.layout?.enum;
    return type && layouts ? [[type, layouts]] : [];
  }),
);

describe("LAYOUTS", () => {
  it("matches the layouts the site file schema declares", () => {
    expect(LAYOUTS).toEqual(declared);
  });
});

describe("withOtherLayouts", () => {
  it("moves every section to its next layout, in a copy", () => {
    const site = loadSample("full");
    const before = JSON.stringify(site);

    const switched = withOtherLayouts(site);

    expect(JSON.stringify(site)).toBe(before);
    const pairs = site.pages.flatMap((page, pageIndex) =>
      page.sections.map((section, index) => [
        section,
        switched.pages[pageIndex]?.sections[index],
      ]),
    );
    expect(pairs.length).toBeGreaterThan(0);
    for (const [original, other] of pairs) {
      expect(other?.type).toBe(original?.type);
      expect(other?.layout).not.toBe(original?.layout);
      expect(LAYOUTS[other?.type ?? "hero"]).toContain(other?.layout);
    }
  });
});

describe("withLayoutsShifted", () => {
  it("reaches every layout of every type in the full sample, step by step", () => {
    const site = loadSample("full");
    const seen = new Map<string, Set<string>>();
    for (let step = 0; step < MOST_LAYOUTS; step += 1) {
      for (const page of withLayoutsShifted(site, step).pages) {
        for (const section of page.sections) {
          seen.set(
            section.type,
            (seen.get(section.type) ?? new Set()).add(section.layout),
          );
        }
      }
    }

    expect(MOST_LAYOUTS).toBe(3);
    for (const [type, layouts] of Object.entries(LAYOUTS)) {
      expect([...(seen.get(type) ?? [])].sort(), type).toEqual(
        [...layouts].sort(),
      );
    }
  });

  it("comes back to the start after a type's number of layouts", () => {
    const site = loadSample("full");
    const hero = (shifted: typeof site) => shifted.pages[0].sections[0].layout;

    expect(hero(withLayoutsShifted(site, 3))).toBe(hero(site));
    expect(hero(withLayoutsShifted(site, 0))).toBe(hero(site));
  });
});
