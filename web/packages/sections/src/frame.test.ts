// @vitest-environment jsdom
import type { SiteFile } from "@taban/site-types";
import { describe, expect, it } from "vitest";

import { renderPage, standInMedia } from "./index.ts";
import type { PreviewFrame } from "./index.ts";
import { fixtureSlugs, loadFixture, loadSample } from "./testing.tsx";

/** The team app's preview addresses, as the frame route builds them. */
const frame: PreviewFrame = {
  pageHref: (slug) => `/sites/s1?page=${encodeURIComponent(slug)}&width=375`,
};

async function framed(site: SiteFile, slug: string): Promise<Document> {
  const html = await renderPage(site, slug, {
    mode: "preview",
    ...standInMedia(site),
    frame,
  });
  return new DOMParser().parseFromString(html, "text/html");
}

const PAGES = [
  ...fixtureSlugs().map((slug) => [slug, loadFixture(slug)] as const),
  ["the full sample", loadSample("full")] as const,
].flatMap(([name, site]) =>
  site.pages.map((page) => [name, page.slug, site] as const),
);

describe("a page in the preview frame", () => {
  it.each(PAGES)(
    "%s, page %j: a click leaves for no other host",
    async (_name, slug, site) => {
      const doc = await framed(site, slug);
      const previews = new Set(
        site.pages.map((page) => frame.pageHref(page.slug)),
      );

      // Every link without a target of its own opens a new window, which
      // the frame's sandbox refuses.
      const base = doc.head.querySelectorAll("base");
      expect(base).toHaveLength(1);
      expect(base[0]?.getAttribute("target")).toBe("_blank");
      expect(base[0]?.hasAttribute("href")).toBe(false);

      for (const link of doc.querySelectorAll("a[href]")) {
        const href = link.getAttribute("href") ?? "";
        const target = link.getAttribute("target");
        if (target === "_top") {
          // Only the site's own pages, shown by the preview.
          expect(previews).toContain(href);
        } else if (target === "_self") {
          // Only a place on the same page.
          expect(href).toMatch(/^#/);
        } else {
          expect([null, "_blank"]).toContain(target);
          // A link within the site never falls through to a new window.
          expect(href).not.toMatch(/^[/#]/);
        }
      }
    },
  );

  it("links every page of the site from its navigation, to the top window", async () => {
    const site = loadSample("full");
    const doc = await framed(site, "");
    const nav = [...doc.querySelectorAll('nav[aria-label="Main"] a')];

    expect(nav.map((link) => link.getAttribute("href"))).toEqual(
      site.pages.map((page) => frame.pageHref(page.slug)),
    );
    expect(nav.every((link) => link.getAttribute("target") === "_top")).toBe(
      true,
    );
  });

  it("sends the quote button to the form's page from another page", async () => {
    const site = loadFixture("clovermint-lawn-co");
    const form = site.pages.find((page) =>
      page.sections.some((section) => section.type === "quote_form"),
    );
    const other = site.pages.find((page) => page !== form);
    if (
      form === undefined ||
      other === undefined ||
      site.primary_action !== "quote"
    ) {
      throw new Error(
        "The fixture no longer has a quote form on one page of two.",
      );
    }

    const there = await framed(site, other.slug);
    const here = await framed(site, form.slug);

    expect(
      there.querySelector(`[data-header-action] a`)?.getAttribute("href"),
    ).toBe(frame.pageHref(form.slug));
    expect(
      here.querySelector(`[data-header-action] a`)?.getAttribute("target"),
    ).toBe("_self");
  });
});

describe("a page outside the frame", () => {
  it.each(PAGES)(
    "%s, page %j: links as it always has",
    async (_name, slug, site) => {
      const html = await renderPage(site, slug, {
        mode: "preview",
        ...standInMedia(site),
      });

      expect(html).not.toContain("<base");
      expect(html).not.toMatch(/target="_(top|self)"/);
    },
  );
});
