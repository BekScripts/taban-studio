import { describe, expect, it } from "vitest";

import { buildCss, classNamesIn } from "./build.ts";

describe("classNamesIn", () => {
  it("lists each class once, in first-seen order", () => {
    const markup =
      '<a class="p-3 text-text"><b class=" text-text  md:flex"></b></a>';

    expect(classNamesIn(markup)).toEqual(["p-3", "text-text", "md:flex"]);
  });
});

describe("buildCss", () => {
  it("maps theme utilities onto the theme's custom properties", async () => {
    const css = await buildCss(["bg-surface", "p-3", "rounded-button"]);

    expect(css).toContain("background-color:var(--color-surface)");
    expect(css).toContain("padding:var(--space-3)");
    expect(css).toContain("border-radius:var(--button-radius)");
  });

  it("produces nothing for a class outside the theme tokens", async () => {
    const baseline = await buildCss([]);

    for (const name of ["text-lg", "p-8", "bg-red-500", "font-sans"]) {
      expect(await buildCss([name]), name).toBe(baseline);
    }
  });

  it("declares none of the theme's custom properties itself", async () => {
    const css = await buildCss(["bg-primary", "text-display", "font-heading"]);

    expect(css).not.toMatch(
      /--(color|font|text|space|radius|shadow|content|button|line-height)[\w-]*\s*:/,
    );
  });

  it("writes transparent as transparent, not as a hex colour", async () => {
    const css = await buildCss([]);

    expect(css).toContain("background-color:transparent");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("does not carry one build's classes into the next", async () => {
    await buildCss(["bg-accent"]);

    expect(await buildCss(["p-3"])).not.toContain(".bg-accent");
  });
});
