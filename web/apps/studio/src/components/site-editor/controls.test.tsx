import axe from "axe-core";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { formFor, openDraft, readPost } from "../../lib/site-editor/editor.ts";
import { partsOf } from "../../lib/site-editor/parts.ts";
import {
  COMPILED,
  SITES,
  html,
  part,
  post,
  site,
} from "../../lib/site-editor/testing.tsx";
import type { Control } from "../../lib/site-editor/tree.ts";

import { Field } from "./controls.tsx";

/** What axe finds wrong with a form, in a page of its own. */
async function violations(form: string): Promise<string[]> {
  const dom = new JSDOM(
    `<!doctype html><html lang="en"><head><title>Edit</title></head><body><main><h1>Edit</h1>${form}</main></body></html>`,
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

/** Every control in a form, depth first. */
function controls(control: Control): Control[] {
  switch (control.kind) {
    case "group":
      return [control, ...control.children.flatMap(controls)];
    case "fillable":
      return [control, ...controls(control.inner)];
    case "list":
      return [
        control,
        ...control.items.flatMap((entry) => controls(entry.control)),
      ];
    default:
      return [control];
  }
}

describe("the content editor's form", () => {
  const cases = SITES.flatMap(([name, siteFile]) =>
    partsOf(COMPILED, siteFile).map((which) => ({
      name,
      siteFile,
      which,
      key: which.key,
    })),
  );

  it.each(cases)(
    "$name, $key: axe finds nothing wrong, errors shown",
    async ({ siteFile, which }) => {
      const draft = openDraft(siteFile, which);
      const errors = new Map(
        controls(formFor(which, siteFile, draft).tree).map((control) => [
          control.path,
          "Check this.",
        ]),
      );
      const { tree } = formFor(which, siteFile, draft, errors);

      expect(
        await violations(
          renderToStaticMarkup(<form>{<Field control={tree} />}</form>),
        ),
      ).toEqual([]);
    },
    // axe over a long page takes seconds while the whole suite runs at once.
    30_000,
  );

  it("ties each error to its field", () => {
    const full = site("examples/full.json");
    const which = part(full, "business");
    const { tree } = formFor(
      which,
      full,
      openDraft(full, which),
      new Map([["business.tagline", "Too long."]]),
    );
    const document = new JSDOM(renderToStaticMarkup(<Field control={tree} />))
      .window.document;

    const input = document.querySelector('[name="business.tagline"]');
    const described = (input?.getAttribute("aria-describedby") ?? "").split(
      " ",
    );
    expect(input?.getAttribute("aria-invalid")).toBe("true");
    expect(
      described.map((id) => document.getElementById(id)?.textContent),
    ).toContain("Too long.");
  });

  it("names each list button after its item", () => {
    const full = site("examples/full.json");
    const which = part(full, "page:contact");
    const document = new JSDOM(html(full, which)).window.document;

    const remove = document.querySelector(
      '[value="remove:pages[1].sections[3].items[0]"]',
    );
    expect(remove?.textContent).toBe("Remove");
    expect(remove?.getAttribute("aria-label")).toMatch(/^Remove: FAQ item 1/);
  });

  it("names each button with its visible words first", () => {
    const full = site("examples/full.json");
    const document = new JSDOM(html(full, part(full, "page:contact"))).window
      .document;

    const buttons = [...document.querySelectorAll("button[aria-label]")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("aria-label")).toMatch(
        new RegExp(`^${button.textContent}\\b`),
      );
    }
  });

  it("is drawn the same after an add, with the new item's fields empty", async () => {
    const full = site("examples/full.json");
    const which = part(full, "page:contact");
    const added = readPost(
      which,
      full,
      post(html(full, which)),
      "add:pages[1].sections[3].items",
    );
    if (added.kind !== "changed") throw new Error(added.kind);

    expect(await violations(html(full, which, added.draft))).toEqual([]);
  }, 30_000);
});
