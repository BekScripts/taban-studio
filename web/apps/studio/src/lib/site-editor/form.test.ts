import { describe, expect, it } from "vitest";

import { isRecord, own, variantOf } from "./draft.ts";
import { readPost, siteToSave } from "./editor.ts";
import {
  READ_ONLY_ONCE_SAVED,
  conditionOn,
  isStructure,
  partsOf,
} from "./parts.ts";
import { child, fieldId, item } from "./paths.ts";
import { valueAt } from "./read.ts";
import type { Json, SchemaNode } from "./schema.ts";
import { COMPILED, SITES, dom, html, post } from "./testing.tsx";

/** How the form must show one value of the site file. */
interface Leaf {
  readonly path: string;
  readonly shown: "field" | "placeholder" | "saved" | "note";
}

/**
 * Every value a part holds, and how the form must show it: as a field named
 * by its path, as a placeholder's note, as a saved review's text, or as the
 * note in place of a field the editor doesn't offer.
 */
function leaves(
  node: SchemaNode,
  value: Json | undefined,
  path: string,
  site: Readonly<Record<string, Json>>,
  shown: Leaf["shown"] = "field",
): Leaf[] {
  if (value === undefined || isStructure(path)) return [];
  const condition = conditionOn(path);
  if (
    condition !== undefined &&
    valueAt(site, condition.when.path) === condition.when.equals
  ) {
    return [{ path, shown: "note" }];
  }
  switch (node.kind) {
    case "fixed":
      return [];
    case "nullable":
      return value === null
        ? [{ path, shown }]
        : leaves(node.inner, value, path, site, shown);
    case "fillable":
      return isRecord(value) && Object.hasOwn(value, "placeholder")
        ? [{ path, shown: "placeholder" }]
        : leaves(node.inner, value, path, site, shown);
    case "list": {
      if (!Array.isArray(value)) return [];
      const saved =
        node.item.kind === "object" &&
        READ_ONLY_ONCE_SAVED.has(node.item.title ?? "");
      return (value as readonly Json[]).flatMap((entry, index) =>
        leaves(
          node.item,
          entry,
          item(path, index),
          site,
          saved ? "saved" : shown,
        ),
      );
    }
    case "union":
    case "object": {
      const object = node.kind === "object" ? node : variantOf(node, value);
      if (object === undefined || !isRecord(value)) return [];
      return object.fields.flatMap((spec) =>
        leaves(
          spec.node,
          own<Json>(value, spec.key),
          child(path, spec.key),
          site,
          shown,
        ),
      );
    }
    default:
      return [{ path, shown }];
  }
}

const CASES = SITES.flatMap(([name, site]) =>
  partsOf(COMPILED, site).map((part) => ({ name, site, part, key: part.key })),
);

describe("the content editor's form, for every part of every fixture and sample", () => {
  it.each(CASES)(
    "$name, $key: shows every value it holds",
    ({ site, part }) => {
      const document = dom(html(site, part));
      const names = new Set(
        [...document.querySelectorAll("[name]")].map((control) =>
          control.getAttribute("name"),
        ),
      );
      const named = (name: string) => names.has(name);

      for (const leaf of leaves(
        part.node,
        valueAt(site, part.path),
        part.path,
        site,
      )) {
        switch (leaf.shown) {
          case "field":
            expect(named(leaf.path), leaf.path).toBe(true);
            break;
          case "placeholder":
            expect(named(`${leaf.path}~placeholder`), leaf.path).toBe(true);
            break;
          case "saved":
          case "note":
            expect(
              document.getElementById(fieldId(leaf.path)),
              leaf.path,
            ).not.toBeNull();
            expect(named(leaf.path), leaf.path).toBe(false);
            break;
        }
      }
    },
  );

  it.each(CASES)("$name, $key: uses every id once", ({ site, part }) => {
    const ids = [...html(site, part).matchAll(/ id="([^"]+)"/g)].map(
      ([, id]) => id,
    );

    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([]);
  });

  it.each(CASES)("$name, $key: offers no structure", ({ site, part }) => {
    const names = [...dom(html(site, part)).querySelectorAll("[name]")].map(
      (control) => control.getAttribute("name") ?? "",
    );

    expect(
      names.filter((name) => isStructure(name.split("~")[0] ?? "")),
    ).toEqual([]);
  });

  it.each(CASES)(
    "$name, $key: saved unchanged gives the same site file",
    ({ site, part }) => {
      const sent = readPost(part, site, post(html(site, part)), "save");

      expect(sent.kind).toBe("save");
      if (sent.kind !== "save") return;
      expect(Object.fromEntries(sent.errors)).toEqual({});
      expect(siteToSave(site, part, sent.draft)).toEqual(site);
    },
  );
});

describe("every section type", () => {
  it("is in some fixture or sample this test covers", () => {
    const pages = SITES.flatMap(([, site]) =>
      Array.isArray(site.pages) ? (site.pages as readonly Json[]) : [],
    );
    const types = new Set(
      pages.flatMap((page) =>
        isRecord(page) && Array.isArray(page.sections)
          ? (page.sections as readonly Json[]).map((section) =>
              isRecord(section) ? section.type : undefined,
            )
          : [],
      ),
    );
    const sections = COMPILED.root.fields.find(
      (spec) => spec.key === "pages",
    )?.node;
    const page = sections?.kind === "list" ? sections.item : undefined;
    const union =
      page?.kind === "object"
        ? page.fields.find((spec) => spec.key === "sections")?.node
        : undefined;
    const variants =
      union?.kind === "list" && union.item.kind === "union"
        ? [...union.item.variants.keys()]
        : [];

    expect(variants.length).toBeGreaterThan(0);
    expect(variants.filter((type) => !types.has(type))).toEqual([]);
  });
});
