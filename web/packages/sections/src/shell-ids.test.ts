// @vitest-environment jsdom
import { expect, it } from "vitest";

import { fixtureSlugs, loadFixture, render } from "./testing.tsx";

it("the page shell writes no element id of its own but main", async () => {
  // This list is copied by hand into `SHELL_IDS` in
  // packages/taban-domain/src/taban_domain/skeleton.py, which gives a new
  // site's sections their ids and must never pick one of the shell's. If the
  // shell gains or loses an id, change both together.
  const site = loadFixture(fixtureSlugs()[0] ?? "");
  const page = site.pages[0];
  // Every optional part of the shell on: the structured data and the banner.
  const html = await render(site, page.slug, "preview", true, true);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const sections = page.sections.flatMap(
    (section) => doc.getElementById(section.id) ?? [],
  );

  const shellIds = [...doc.querySelectorAll("[id]")]
    .filter((element) => !sections.some((section) => section.contains(element)))
    .map((element) => element.id);

  expect(sections).toHaveLength(page.sections.length);
  expect(shellIds).toEqual(["main"]);
});
