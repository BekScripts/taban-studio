import type { ThemeContrastOut } from "@taban/services";
import { describe, expect, it } from "vitest";

import { post, site, SITES } from "../site-editor/testing.tsx";

import type { LookValues } from "./look.ts";
import {
  applyChoice,
  lookNote,
  lookOf,
  panelFor,
  readLook,
  siteWithLook,
} from "./look.ts";
import { structureHtml } from "./testing.tsx";

const FULL = "examples/full.json";

/** An answer from the API, for a choice whose primary fails or passes. */
function answer(
  values: LookValues,
  primary: Partial<NonNullable<ThemeContrastOut["primary"]>> | null,
  palette_allowed = true,
): ThemeContrastOut {
  return {
    theme: values.theme as ThemeContrastOut["theme"],
    palette: null,
    palette_allowed,
    allowed_palettes: ["harbour", "sage"],
    primary:
      primary === null
        ? null
        : {
            colour: values.primary.toLowerCase(),
            passes: false,
            checks: [
              {
                against: "background",
                against_colour: "#ffffff",
                ratio: 1.51,
                minimum: 4.5,
                passes: false,
              },
              {
                against: "surface",
                against_colour: "#f1f4f8",
                ratio: 1.37,
                minimum: 4.5,
                passes: false,
              },
            ],
            passing_primary_shade: "#876c00",
            may_use_as_accent: true,
            ...primary,
          },
  };
}

const PALE: LookValues = {
  theme: "clean",
  palette: "",
  primary: "#FFCC00",
  accent: "#1a6fb5",
  motion: "subtle",
};

describe("the Look form", () => {
  it.each(SITES)("%s saved unchanged gives the same file", (_, siteFile) => {
    const read = readLook(post(structureHtml(siteFile, "look")));

    expect(read.errors.size).toBe(0);
    expect(siteWithLook(siteFile, read.values)).toEqual(siteFile);
  });

  it("notes whether a save changed the look", () => {
    const full = site(FULL);
    const form = structureHtml(full, "look");

    const same = readLook(post(form)).values;
    const lively = readLook(post(form, { "theme.motion": "subtle" })).values;

    expect(lookNote(full, same)).toBe("Saved the look");
    expect(lookNote(full, lively)).toBe("Changed the look");
  });

  it("refuses values the catalogue doesn't have", () => {
    const full = site(FULL);

    const read = readLook(
      post(structureHtml(full, "look"), {
        "theme.id": "neon",
        "theme.palette": "__proto__",
        "theme.primary_colour": "red",
        "theme.accent_colour": "#12345",
        "theme.motion": "wild",
      }),
    );

    expect([...read.errors.keys()].sort()).toEqual(
      ["accent", "motion", "palette", "primary", "theme"].sort(),
    );
  });

  it("leaves an emptied override out of the file", () => {
    const full = site(FULL);

    const read = readLook(
      post(structureHtml(full, "look"), { "theme.accent_colour": "" }),
    );
    const theme = siteWithLook(full, read.values).theme;

    expect(theme).not.toHaveProperty("accent_colour");
    expect(theme).toMatchObject({ primary_colour: "#1a6fb5" });
  });

  it("keeps a colour's saved case when it is typed the same in another", () => {
    const full = site(FULL);

    const read = readLook(
      post(structureHtml(full, "look"), { "theme.accent_colour": "#f2a900" }),
    );

    expect(siteWithLook(full, read.values)).toEqual(full);
  });
});

describe("a colour that doesn't read well", () => {
  it("offers the shade, the accent, removing it, and another palette", () => {
    const panel = panelFor(PALE, answer(PALE, {}), PALE);

    expect(panel?.choices.map((choice) => choice.intent)).toEqual([
      "use-shade",
      "use-as-accent",
      "remove-primary",
    ]);
    expect(panel?.message).toContain("1.51:1 against the background (#ffffff)");
    expect(panel?.message).toContain("Nothing is saved until you press Save.");
    expect(panel?.palettes.map((palette) => palette.id)).toContain("harbour");
  });

  it("says when moving it to the accent replaces the accent", () => {
    const panel = panelFor(PALE, answer(PALE, {}), PALE);

    expect(
      panel?.choices.find((choice) => choice.intent === "use-as-accent")?.hint,
    ).toBe("This replaces the accent colour you chose, #1a6fb5.");
  });

  it("offers keeping the old theme after a switch", () => {
    const saved = { ...PALE, theme: "bold", primary: "#ffcc00" };

    const panel = panelFor(PALE, answer(PALE, {}), saved);

    expect(panel?.choices.at(-1)).toMatchObject({
      intent: "keep-old-theme",
      label: "Keep the Bold theme",
    });
  });

  it("offers only what Python allows", () => {
    const panel = panelFor(
      PALE,
      answer(PALE, { passing_primary_shade: null, may_use_as_accent: false }),
      PALE,
    );

    expect(panel?.choices.map((choice) => choice.intent)).toEqual([
      "remove-primary",
    ]);
  });

  it("shows a palette not made for the theme on its own", () => {
    const values = { ...PALE, theme: "bold", palette: "sage" };

    const panel = panelFor(values, answer(values, null, false), PALE);

    expect(panel?.title).toBe("That palette isn't made for this theme");
    expect(panel?.choices.map((choice) => choice.intent)).toEqual([
      "keep-old-theme",
    ]);
  });

  it("has no panel when the choice can be saved", () => {
    expect(
      panelFor(PALE, answer(PALE, { passes: true }), PALE),
    ).toBeUndefined();
  });
});

describe("a choice in the colour panel", () => {
  const failing = answer(PALE, {});
  const saved = { ...PALE, theme: "warm", palette: "sage" };

  it.each([
    ["use-shade", { primary: "#876c00" }],
    ["use-as-accent", { primary: "", accent: "#FFCC00" }],
    ["remove-primary", { primary: "" }],
    ["keep-old-theme", { theme: "warm", palette: "sage" }],
  ])("%s changes only what it names", (intent, change) => {
    const chosen = applyChoice(intent, PALE, failing, saved, "");

    expect(chosen?.values).toEqual({ ...PALE, ...change });
  });

  it("picks only a palette made for the theme", () => {
    expect(
      applyChoice("pick-palette", PALE, failing, saved, "harbour")?.values,
    ).toEqual({ ...PALE, palette: "harbour" });
    expect(applyChoice("pick-palette", PALE, failing, saved, "noir")).toEqual(
      expect.objectContaining({ values: { ...PALE, palette: "noir" } }),
    );
    expect(
      applyChoice("pick-palette", PALE, failing, saved, "clay"),
    ).toBeUndefined();
  });

  it("refuses a choice the answer doesn't allow", () => {
    const none = answer(PALE, {
      passing_primary_shade: null,
      may_use_as_accent: false,
    });

    expect(applyChoice("use-shade", PALE, none, saved, "")).toBeUndefined();
    expect(applyChoice("use-as-accent", PALE, none, saved, "")).toBeUndefined();
    expect(applyChoice("save", PALE, none, saved, "")).toBeUndefined();
  });

  it("never touches the saved file: a choice changes the form only", () => {
    const full = site(FULL);
    const before = structuredClone(full);

    applyChoice("use-as-accent", lookOf(full), failing, lookOf(full), "");

    expect(full).toEqual(before);
  });
});
