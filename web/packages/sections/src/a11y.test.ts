// @vitest-environment jsdom
import axe from "axe-core";
import { beforeAll, describe, expect, it } from "vitest";

import { render, renderCases } from "./testing.tsx";

/**
 * axe-core over every sample page in every theme and mode. jsdom has no
 * layout, so axe reports colour contrast as "incomplete" rather than
 * checking it; the theme's contrast pairs cover it (ADR 0008), and text over
 * images is held to the rule in the `site-section` skill.
 *
 * The contrast rule stays on. jsdom has no canvas: its `getContext` logs
 * "Not implemented" and returns null. The stub below returns the same null
 * without the log, so axe behaves exactly as before.
 */
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
});

describe.each(renderCases().map((testCase) => [testCase.name, testCase]))(
  "%s",
  (_name, testCase) => {
    it("has no axe-core violations", async () => {
      const html = await render(testCase.site, testCase.slug, testCase.mode);
      const parsed = new DOMParser().parseFromString(html, "text/html");
      document.replaceChild(
        document.importNode(parsed.documentElement, true),
        document.documentElement,
      );

      // `iframes: false`: axe cannot reach into a frame under jsdom, and the
      // booking embed's frame holds the provider's page, not ours. The
      // frame element itself (its title) is still checked.
      const results = await axe.run(document, {
        resultTypes: ["violations"],
        iframes: false,
      });

      const violations = results.violations.map(
        (violation) =>
          `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`,
      );
      expect(violations).toEqual([]);
    });
  },
);
