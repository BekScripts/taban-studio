import axe from "axe-core";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import { SITES, site } from "../../lib/site-editor/testing.tsx";
import type { ThemeContrastOut } from "@taban/services";
import { lookOf } from "../../lib/structure/look.ts";
import { changeRows, openRows } from "../../lib/structure/sections.ts";
import {
  actionState,
  lookState,
  sectionsState,
  structureParts,
} from "../../lib/structure/state.ts";
import type { StructureState } from "../../lib/structure/state.ts";
import {
  VERSION,
  structureHtml,
  structurePart,
} from "../../lib/structure/testing.tsx";

/** What axe finds wrong with a form, in a page of its own. */
async function violations(form: string): Promise<string[]> {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><head><title>Edit</title></head><body><main><h1>Edit</h1><h2>Structure</h2>${form}</main></body></html>`,
    { runScripts: "outside-only" },
  );
  dom.window.eval(axe.source);
  const runner = (dom.window as unknown as { axe: typeof axe }).axe;
  const result = await runner.run(dom.window.document, {
    // jsdom has no layout, so contrast is checked in the real-browser run.
    rules: { "color-contrast": { enabled: false } },
  });
  return result.violations.map(
    (violation) => `${violation.id}: ${violation.help}`,
  );
}

/** A state with an error on every control it draws. */
function withErrors(
  siteFile: Parameters<typeof lookState>[0],
  key: string,
): StructureState {
  const part = structurePart(siteFile, key);
  switch (part.kind) {
    case "look":
      return lookState(
        siteFile,
        part,
        VERSION,
        lookOf(siteFile),
        new Map([
          ["theme", "Check this."],
          ["palette", "Check this."],
          ["primary", "Check this."],
          ["accent", "Check this."],
          ["motion", "Check this."],
        ]),
      );
    case "action":
      return actionState(siteFile, part, VERSION, "call", "Check this.");
    case "sections": {
      const rows = openRows(siteFile, part.page);
      const list = `pages[${String(part.page.index)}].sections`;
      const errors = new Map<string, string>([[list, "Check this."]]);
      rows.forEach((_, index) => {
        const path = `${list}[${String(index)}]`;
        errors.set(path, "Check this.");
        errors.set(`${path}.layout`, "Check this.");
        errors.set(`${path}.hidden`, "Check this.");
      });
      errors.set("new_section", "Check this.");
      return sectionsState(siteFile, part, VERSION, rows, errors);
    }
  }
}

describe("the structure controls' form", () => {
  const cases = SITES.flatMap(([name, siteFile]) =>
    structureParts(siteFile).map((part) => ({ name, siteFile, key: part.key })),
  );

  it.each(cases)(
    "$name, $key: axe finds nothing wrong, as opened and with errors",
    async ({ siteFile, key }) => {
      expect(await violations(structureHtml(siteFile, key))).toEqual([]);
      expect(
        await violations(
          structureHtml(siteFile, key, withErrors(siteFile, key)),
        ),
      ).toEqual([]);
    },
    30_000,
  );

  it("ties every error to its control", () => {
    const full = site("examples/full.json");
    const markup = structureHtml(full, "look", withErrors(full, "look"));
    const document = new JSDOM(markup).window.document;

    for (const id of ["f-theme--palette", "f-theme--primary_colour"]) {
      const control = document.getElementById(id);
      expect(control?.getAttribute("aria-invalid")).toBe("true");
      expect(control?.getAttribute("aria-describedby")).toContain(
        `${id}-error`,
      );
    }
  });

  it("passes axe with the colour panel and a removal to confirm", async () => {
    const full = site("examples/full.json");
    const look = structurePart(full, "look");
    const values = { ...lookOf(full), primary: "#ffcc00" };
    const answer: ThemeContrastOut = {
      theme: "clean",
      palette: null,
      palette_allowed: true,
      allowed_palettes: ["harbour", "sage"],
      primary: {
        colour: "#ffcc00",
        passes: false,
        checks: [
          {
            against: "background",
            against_colour: "#ffffff",
            ratio: 1.51,
            minimum: 4.5,
            passes: false,
          },
        ],
        passing_primary_shade: "#876c00",
        may_use_as_accent: true,
      },
    };
    const panel = lookState(full, look, VERSION, values, new Map(), [], answer);
    const sections = structurePart(full, "sections:contact");
    if (sections.kind !== "sections") throw new Error("not a section list");
    const confirm = sectionsState(
      full,
      sections,
      VERSION,
      undefined,
      new Map(),
      [],
      { confirm: 2 },
    );

    expect(await violations(structureHtml(full, "look", panel))).toEqual([]);
    expect(
      await violations(structureHtml(full, "sections:contact", confirm)),
    ).toEqual([]);
  });

  it.each([
    "reviews:grid",
    "gallery:grid",
    "video:wide:link",
    "before_after:wipe",
    "team:grid",
  ])(
    "passes axe with a new %s section waiting for its fields",
    async (choice) => {
      const full = site("examples/full.json");
      const part = structurePart(full, "sections:contact");
      if (part.kind !== "sections") throw new Error("not a section list");
      const form = new FormData();
      form.set("new_section", choice);
      const change = changeRows(
        full,
        part.page,
        openRows(full, part.page),
        { kind: "add-section" },
        form,
      );
      if (change === undefined || "error" in change)
        throw new Error("not added");

      const markup = structureHtml(
        full,
        "sections:contact",
        sectionsState(full, part, VERSION, change.rows),
      );

      expect(await violations(markup)).toEqual([]);
    },
    30_000,
  );
});
