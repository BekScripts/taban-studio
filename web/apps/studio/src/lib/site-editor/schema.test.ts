import { describe, expect, it } from "vitest";

import { isRecord } from "./draft.ts";
import { fieldId, parent, segments, within } from "./paths.ts";
import type { Json, JsonObject, SchemaNode } from "./schema.ts";
import {
  UnsupportedShapeError,
  compileSchema,
  inputFor,
  isMediaKey,
} from "./schema.ts";
import { COMPILED, SCHEMA, SITES } from "./testing.tsx";
import {
  article,
  labelForKey,
  labelForTitle,
  labelForValue,
  singular,
} from "./words.ts";

/** Every node under `node`, with the key it was compiled under. */
function walk(
  node: SchemaNode,
  key: string,
  seen = new Set<SchemaNode>(),
): [string, SchemaNode][] {
  if (seen.has(node)) return [];
  seen.add(node);
  const own: [string, SchemaNode] = [key, node];
  switch (node.kind) {
    case "object":
      return [
        own,
        ...node.fields.flatMap((spec) => walk(spec.node, spec.key, seen)),
      ];
    case "union":
      return [
        own,
        ...[...node.variants.values()].flatMap((variant) =>
          walk(variant, key, seen),
        ),
      ];
    case "list":
      return [own, ...walk(node.item, key, seen)];
    case "nullable":
    case "fillable":
      return [own, ...walk(node.inner, key, seen)];
    default:
      return [own];
  }
}

/** Every string pattern the schema uses. */
function patterns(value: Json): string[] {
  if (Array.isArray(value)) return (value as readonly Json[]).flatMap(patterns);
  if (!isRecord(value)) return [];
  const own = typeof value.pattern === "string" ? [value.pattern] : [];
  return [...own, ...Object.values(value).flatMap(patterns)];
}

function schemaWith(property: Json): JsonObject {
  return {
    type: "object",
    properties: { field: property },
    required: ["field"],
    additionalProperties: false,
  };
}

describe("the schema", () => {
  it("compiles, with every shape one the editor can draw", () => {
    expect(() => compileSchema(SCHEMA)).not.toThrow();
  });

  it("gives every pattern an input type, or plain text on purpose", () => {
    const keyPattern = (model: string) => {
      const properties = ((SCHEMA.$defs as JsonObject)[model] as JsonObject)
        .properties;
      return patterns((properties as JsonObject).storage_key ?? null)[0];
    };
    // Colours, country and language codes, slugs and storage keys: typed as
    // text, and all but the country code are structure the form never shows.
    const plain = new Set([
      "^#[0-9a-fA-F]{6}$",
      "^[A-Z]{2}$",
      "^[a-z]{2,3}(-[A-Z]{2})?$",
      "^[a-z0-9]+(-[a-z0-9]+)*$",
      "^([a-z0-9]+(-[a-z0-9]+)*)?$",
      keyPattern("Captions"),
      keyPattern("ImageAsset"),
    ]);

    const unknown = [...new Set(patterns(SCHEMA))].filter(
      (pattern) => inputFor(pattern) === "text" && !plain.has(pattern),
    );

    expect(unknown).toEqual([]);
  });

  it("types links, email, phone numbers and times", () => {
    expect(inputFor("^https://\\S+$")).toBe("url");
    expect(inputFor("^(https://youtu\\.be/x)$")).toBe("url");
    expect(inputFor("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")).toBe("email");
    expect(inputFor("^\\+[1-9][0-9]{6,14}$")).toBe("tel");
    expect(inputFor("^([01][0-9]|2[0-3]):[0-5][0-9]$")).toBe("time");
    expect(inputFor(undefined)).toBe("text");
  });

  it("makes paragraph boxes of long text, and lines of short", () => {
    const short = compileSchema(schemaWith({ type: "string", maxLength: 120 }))
      .root.fields[0]?.node;
    const lines = compileSchema(schemaWith({ type: "string", maxLength: 300 }))
      .root.fields[0]?.node;
    const long = compileSchema(schemaWith({ type: "string", maxLength: 2000 }))
      .root.fields[0]?.node;

    expect(
      [short, lines, long].map((node) =>
        node?.kind === "text" ? node.lines : 0,
      ),
    ).toEqual([1, 3, 8]);
  });

  it("makes a choice of a small whole number range", () => {
    const node = compileSchema(
      schemaWith({ type: "integer", minimum: 1, maximum: 5 }),
    ).root.fields[0]?.node;

    expect(node).toEqual({ kind: "choice", options: [1, 2, 3, 4, 5] });
  });

  it("knows a placeholder field, with or without null", () => {
    const placeholder = {
      type: "object",
      properties: { note: { type: "string" } },
    };
    const schema = {
      ...schemaWith({
        anyOf: [
          { oneOf: [{ type: "string" }, { $ref: "#/$defs/Placeholder" }] },
          { type: "null" },
        ],
      }),
      $defs: { Placeholder: placeholder },
    };

    const node = compileSchema(schema).root.fields[0]?.node;

    expect(node?.kind).toBe("nullable");
    expect(node?.kind === "nullable" ? node.inner.kind : undefined).toBe(
      "fillable",
    );
  });

  it.each([
    ["a number", { type: "number" }],
    [
      "anyOf of three",
      { anyOf: [{ type: "string" }, { type: "integer" }, { type: "null" }] },
    ],
    [
      "oneOf without a placeholder",
      { oneOf: [{ type: "string" }, { type: "integer" }] },
    ],
    ["an unknown reference", { $ref: "#/$defs/Missing" }],
    ["an outside reference", { $ref: "https://example.com/schema" }],
    ["an array without items", { type: "array" }],
  ])(
    "refuses %s, so a new shape can't be dropped from the form",
    (_, property) => {
      expect(() => compileSchema(schemaWith(property as Json))).toThrow(
        UnsupportedShapeError,
      );
    },
  );

  it("makes media pickers only of `_id` and `_ids` slugs", () => {
    const media = walk(COMPILED.root, "").filter(
      ([, node]) => node.kind === "media",
    );

    expect(media.length).toBeGreaterThan(0);
    expect(media.every(([key]) => isMediaKey(key))).toBe(true);
  });

  it("covers all sixteen section types", () => {
    const unions = walk(COMPILED.root, "").filter(
      ([key, node]) => key === "sections" && node.kind === "union",
    );

    expect(
      unions.map(([, node]) =>
        node.kind === "union" ? node.variants.size : 0,
      ),
    ).toEqual([16]);
  });
});

describe("the `_id` naming rule", () => {
  /** Every value under a `_id` or `_ids` key in a site file. */
  function references(value: Json, key = ""): string[] {
    if (Array.isArray(value)) {
      return (value as readonly Json[]).flatMap((entry) =>
        references(entry, key),
      );
    }
    if (isRecord(value)) {
      return Object.entries(value).flatMap(([name, entry]) =>
        references(entry, name),
      );
    }
    return typeof value === "string" && isMediaKey(key) ? [value] : [];
  }

  it.each(SITES)("names only media in %s", (_, siteFile) => {
    const ids = new Set(
      (Array.isArray(siteFile.media)
        ? (siteFile.media as readonly Json[])
        : []
      ).map((entry) => (isRecord(entry) ? entry.id : undefined)),
    );

    expect(references(siteFile).filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe("paths", () => {
  it.each([
    ["business", ["business"]],
    [
      "pages[0].sections[12].items[1].answer",
      ["pages", 0, "sections", 12, "items", 1, "answer"],
    ],
    ["", []],
  ])("reads %s", (path, steps) => {
    expect(segments(path)).toEqual(steps);
  });

  it.each([
    "pages.",
    "[0]",
    "pages[0]x",
    "a..b",
    "Business",
    "pages[x]",
    "pages[12345]",
  ])("refuses %s", (path) => {
    expect(segments(path)).toBeUndefined();
  });

  it("gives each path its own id", () => {
    expect(fieldId("pages[0].sections[2].heading")).toBe(
      "f-pages-0--sections-2--heading",
    );
    expect(fieldId("pages[0].sections[2].heading")).not.toBe(
      fieldId("pages[02].sections[2].heading"),
    );
  });

  it("finds a path's parent, and what's inside another", () => {
    expect(parent("pages[0].sections[2]")).toBe("pages[0].sections");
    expect(parent("pages[0].sections")).toBe("pages[0]");
    expect(within("pages[10].heading", "pages[1]")).toBe(false);
    expect(within("pages[1].heading", "pages[1]")).toBe(true);
  });
});

describe("words", () => {
  it.each([
    ["background_image_id", "Background image"],
    ["media_ids", "Media"],
    ["nav_label", "Navigation label"],
    ["source_url", "Source link"],
    ["seo", "Search listing"],
  ])("calls %s %s", (key, label) => {
    expect(labelForKey(key)).toBe(label);
  });

  it("writes model names and values out", () => {
    expect(labelForTitle("FaqItem")).toBe("FAQ item");
    expect(labelForTitle("CtaBandSection")).toBe("Call to action band section");
    expect(labelForValue("client_provided")).toBe("Client provided");
    expect(labelForValue(4)).toBe("4");
  });

  it("makes one of a list, and its article", () => {
    expect(singular("Service areas")).toBe("Service area");
    expect(singular("Categories")).toBe("Category");
    expect(singular("Address")).toBe("Address");
    expect(article("opening period")).toBe("an");
    expect(article("review")).toBe("a");
  });
});
