import { readFileSync } from "node:fs";

import { themes } from "@solise/site-types";
import type { SiteFile, ThemeColours, ThemeId } from "@solise/site-types";
import { describe, expect, it } from "vitest";

import { resolveColours, themeCss, themeVariables } from "./index";

const root = new URL("../../../../", import.meta.url);

function read(path: string): string {
  return readFileSync(new URL(path, root), "utf8");
}

interface OverrideCase {
  name: string;
  theme: SiteFile["theme"];
  colours: ThemeColours;
}

const themeIds = Object.keys(themes) as ThemeId[];
const cases = JSON.parse(
  read("contracts/theme-override-cases.json"),
) as OverrideCase[];

/** Every `--property` named in the generated reference page. */
const documented = [
  ...new Set(
    [...read("docs/reference/themes.md").matchAll(/`(--[a-z0-9-]+)`/g)].map(
      (match) => match[1],
    ),
  ),
].sort();

describe("themeVariables", () => {
  it("documents a property set to check against", () => {
    expect(documented).toContain("--color-primary");
    expect(documented).toContain("--shadow-card");
  });

  it.each(themeIds)(
    "gives %s exactly the documented properties, none empty",
    (id) => {
      const variables = themeVariables(id);

      expect(Object.keys(variables).sort()).toEqual(documented);
      expect(Object.values(variables).filter((value) => value === "")).toEqual(
        [],
      );
    },
  );

  it("writes sizes in rem and weights and line heights unitless", () => {
    const variables = themeVariables("clean");

    expect(variables["--space-3"]).toBe("0.75rem");
    expect(variables["--text-display"]).toBe("3rem");
    expect(variables["--content-width"]).toBe("72rem");
    expect(variables["--font-heading-weight"]).toBe("700");
    expect(variables["--line-height-body"]).toBe("1.6");
  });

  it("draws a solid button as a primary fill with small corners", () => {
    const variables = themeVariables("clean");

    expect(variables["--button-background"]).toBe("#1e4fb8");
    expect(variables["--button-text"]).toBe("#ffffff");
    expect(variables["--button-radius"]).toBe("0.25rem");
    expect(variables["--shadow-card"]).toBe("none");
  });

  it("draws a pill button with fully rounded ends and a soft card shadow", () => {
    const variables = themeVariables("warm");

    expect(variables["--button-radius"]).toBe("999px");
    expect(variables["--shadow-card"]).toContain("rgb(0 0 0 / 0.08)");
  });

  it("draws an outline button with primary text on no fill", () => {
    const variables = themeVariables("bold");

    expect(variables["--button-background"]).toBe("transparent");
    expect(variables["--button-text"]).toBe("#ffd23f");
    expect(variables["--button-border"]).toBe("#ffd23f");
  });

  it("applies a primary override to the colour and the derived button", () => {
    const variables = themeVariables("clean", { primary_colour: "#FFD23F" });

    expect(variables["--color-primary"]).toBe("#ffd23f");
    expect(variables["--color-on-primary"]).toBe("#000000");
    expect(variables["--button-background"]).toBe("#ffd23f");
    expect(variables["--button-text"]).toBe("#000000");
  });

  it("applies an outline button's primary override to its text", () => {
    const variables = themeVariables("bold", { primary_colour: "#e0f0ff" });

    expect(variables["--button-text"]).toBe("#e0f0ff");
  });

  it("applies an accent override", () => {
    const variables = themeVariables("warm", { accent_colour: "#3ddc97" });

    expect(variables["--color-accent"]).toBe("#3ddc97");
    expect(variables["--color-on-accent"]).toBe("#000000");
    expect(variables["--color-primary"]).toBe(themes.warm.colours.primary);
  });

  it("treats null overrides, as a site file may write them, as none", () => {
    expect(
      themeVariables("clean", { primary_colour: null, accent_colour: null }),
    ).toEqual(themeVariables("clean"));
  });

  it("never changes the catalogue", () => {
    themeVariables("clean", { primary_colour: "#000000" });

    expect(themes.clean.colours.primary).toBe("#1e4fb8");
  });
});

describe("override parity with Python's resolve_theme", () => {
  it("has cases for both valid samples and every theme", () => {
    const names = cases.map((entry) => entry.name);

    expect(names).toContain("sample full.json");
    expect(names).toContain("sample minimal.json");
    expect(new Set(cases.map((entry) => entry.theme.id))).toEqual(
      new Set(themeIds),
    );
  });

  it.each(cases.map((entry) => [entry.name, entry] as const))(
    "%s resolves to the same colours",
    (_name, entry) => {
      expect(resolveColours(entry.theme.id, entry.theme)).toEqual(
        entry.colours,
      );
    },
  );

  it.each(cases.map((entry) => [entry.name, entry] as const))(
    "%s sets the same colour properties",
    (_name, entry) => {
      const variables = themeVariables(entry.theme.id, entry.theme);

      expect(variables["--color-primary"]).toBe(entry.colours.primary);
      expect(variables["--color-on-primary"]).toBe(entry.colours.on_primary);
      expect(variables["--color-accent"]).toBe(entry.colours.accent);
      expect(variables["--color-on-accent"]).toBe(entry.colours.on_accent);
    },
  );
});

describe("themeCss", () => {
  it("writes every property as one rule for the selector", () => {
    const css = themeCss(":root", "warm");
    const variables = themeVariables("warm");

    expect(css.startsWith(":root{")).toBe(true);
    expect(css.endsWith("}")).toBe(true);
    for (const [property, value] of Object.entries(variables)) {
      expect(css).toContain(`${property}:${value}`);
    }
    expect(css.match(/\{|\}/g)).toHaveLength(2);
  });

  it("applies colour overrides", () => {
    expect(themeCss(":root", "clean", { primary_colour: "#FFD23F" })).toContain(
      "--color-primary:#ffd23f;",
    );
  });

  it.each(["red", "#fff", "#12345g", "#123456;color:red", "</style>"])(
    "refuses the override %s",
    (colour) => {
      expect(() =>
        themeCss(":root", "clean", { primary_colour: colour }),
      ).toThrow(/must be written as #rrggbb/);
      expect(() =>
        themeCss(":root", "clean", { accent_colour: colour }),
      ).toThrow(/must be written as #rrggbb/);
    },
  );
});
