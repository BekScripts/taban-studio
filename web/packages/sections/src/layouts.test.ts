import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { LAYOUTS, withOtherLayouts } from "./layouts.ts";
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
  it("switches every section to its other layout, in a copy", () => {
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
