/**
 * The fixture sites in `fixtures/sites/`: each is valid against the site
 * file JSON Schema, and between them they use every section type in both of
 * its layouts.
 */
import { readFileSync, readdirSync } from "node:fs";

import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import type { SiteFile } from "./index";

const root = new URL("../../../../", import.meta.url);
const fixtures = new URL("fixtures/sites/", root);

interface SchemaDefinition {
  readonly properties?: {
    readonly type?: { readonly const?: string };
    readonly layout?: { readonly enum?: readonly string[] };
  };
}

const schema = JSON.parse(
  readFileSync(new URL("contracts/site-file.schema.json", root), "utf8"),
) as { readonly $defs: Readonly<Record<string, SchemaDefinition>> };

const ajv = new Ajv2020({ allErrors: true });
// Pydantic's `discriminator` objects are annotations here; see index.test.ts.
ajv.addKeyword({ keyword: "discriminator" });
const validate = ajv.compile(schema as object);

const slugs = readdirSync(fixtures, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

function read(slug: string): SiteFile {
  return JSON.parse(
    readFileSync(new URL(`${slug}/site.json`, fixtures), "utf8"),
  ) as SiteFile;
}

describe.each(slugs)("the %s fixture", (slug) => {
  it("is valid against the site file JSON Schema", () => {
    const valid = validate(read(slug));

    expect(validate.errors ?? []).toEqual([]);
    expect(valid).toBe(true);
  });

  it("holds no placeholder", () => {
    expect(JSON.stringify(read(slug))).not.toContain('"placeholder"');
  });
});

describe("the fixtures together", () => {
  it("use every section type in every one of its layouts", () => {
    const declared = Object.values(schema.$defs)
      .flatMap((definition) => {
        const type = definition.properties?.type?.const;
        const layouts = definition.properties?.layout?.enum;
        return type && layouts
          ? layouts.map((layout) => `${type}: ${layout}`)
          : [];
      })
      .sort();
    const used = new Set(
      slugs.flatMap((slug) =>
        read(slug).pages.flatMap((page) =>
          page.sections.map((section) => `${section.type}: ${section.layout}`),
        ),
      ),
    );

    expect(declared).toHaveLength(35);
    expect([...used].sort()).toEqual(declared);
  });
});
