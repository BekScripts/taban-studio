import { describe, expect, it } from "vitest";

import { post, site, SITES } from "../site-editor/testing.tsx";

import {
  actionChoices,
  hasVisibleQuoteForm,
  readAction,
  siteWithAction,
} from "./action.ts";
import { savedSections, withSections } from "./sections.ts";
import { structureHtml, structurePart } from "./testing.tsx";

describe("the Main button form", () => {
  it.each(SITES)("%s saved unchanged gives the same file", (_, siteFile) => {
    const read = readAction(siteFile, post(structureHtml(siteFile, "action")));

    expect(read.error).toBeUndefined();
    expect(siteWithAction(siteFile, read.value)).toEqual(siteFile);
  });

  it("offers each action only with what it needs", () => {
    const offered = (name: string) =>
      actionChoices(site(name))
        .filter((choice) => choice.missing === undefined)
        .map((choice) => choice.id);

    expect(offered("copperlark-plumbing")).toEqual(["call", "quote"]);
    expect(offered("ironquill-barbers")).toEqual(["call", "booking"]);
    expect(offered("examples/minimal.json")).toEqual(["call"]);
  });

  it("draws an action that isn't offered as words, not a choice", () => {
    const markup = structureHtml(site("examples/minimal.json"), "action");

    expect(markup).not.toContain('value="booking"');
    expect(markup).toContain(
      "Book online: Add the booking link in Business first.",
    );
  });

  it("refuses quote when no quote form is shown", () => {
    const siteFile = site("copperlark-plumbing");
    const part = structurePart(siteFile, "sections:contact");
    if (part.kind !== "sections") throw new Error("not a section list");
    const hidden = withSections(
      siteFile,
      part.page,
      savedSections(siteFile, part.page).map((section) => ({
        ...section,
        hidden: true,
      })),
    );

    const read = readAction(
      hidden,
      post(structureHtml(siteFile, "action"), { primary_action: "quote" }),
    );

    expect(hasVisibleQuoteForm(hidden)).toBe(false);
    expect(read.error).toBe(
      "Add a quote form section to a page, or show a hidden one, first.",
    );
  });

  it("leaves a booking without its link for Python to refuse", () => {
    const siteFile = site("copperlark-plumbing");

    const read = readAction(
      siteFile,
      post(structureHtml(siteFile, "action"), { primary_action: "booking" }),
    );

    expect(read).toEqual({ value: "booking", error: undefined });
  });

  it.each(["text", "__proto__", ""])(
    "refuses a value it doesn't offer: %j",
    (value) => {
      const siteFile = site("copperlark-plumbing");

      const read = readAction(
        siteFile,
        post(structureHtml(siteFile, "action"), { primary_action: value }),
      );

      expect(read.error).toBe("Choose one of the actions.");
    },
  );
});
