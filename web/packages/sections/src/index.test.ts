import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { sectionNames, themeVariables } from "./index";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const schema = JSON.parse(
  readFileSync(join(root, "contracts/site-file.schema.json"), "utf8"),
) as {
  readonly $defs: Readonly<
    Record<
      string,
      {
        readonly properties?: {
          readonly type?: { readonly const?: string };
          readonly layout?: unknown;
        };
      }
    >
  >;
};

/** Every section type the site file schema declares. */
const declared = Object.values(schema.$defs).flatMap((definition) => {
  const type = definition.properties?.type?.const;
  return type && definition.properties.layout ? [type] : [];
});

describe("@solise/sections", () => {
  it("draws every section type the schema declares", () => {
    expect(declared).toHaveLength(11);
    expect([...sectionNames].sort()).toEqual([...declared].sort());
  });

  it("exports the theme's CSS custom properties", () => {
    expect(themeVariables("clean")["--color-background"]).toBe("#ffffff");
  });
});
