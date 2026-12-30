import { describe, expect, it } from "vitest";

import { PHONE, previewPage, previewPages, previewWidth } from "./preview";
import { isPreviewFrame, previewFrameHref, sitePreviewHref } from "./routes";

const PAGES = previewPages({
  pages: [
    { slug: "", nav_label: "Home" },
    { slug: "services", nav_label: "Services" },
  ],
});

describe("previewWidth", () => {
  it.each([
    ["375", 375],
    ["768", 768],
    ["1280", 1280],
  ])("knows %s", (value, pixels) => {
    expect(previewWidth(value).pixels).toBe(pixels);
  });

  it.each([undefined, "", "1024", "constructor", "375px"])(
    "shows a phone for %j",
    (value) => {
      expect(previewWidth(value)).toBe(PHONE);
    },
  );
});

describe("previewPages", () => {
  it("lists the pages in order, with their labels", () => {
    expect(PAGES).toEqual([
      { slug: "", label: "Home" },
      { slug: "services", label: "Services" },
    ]);
  });

  it.each([null, "x", [], { pages: "x" }, { pages: [null, 3, { slug: 4 }] }])(
    "reads nothing from %j",
    (file) => {
      expect(previewPages(file)).toEqual([]);
    },
  );
});

describe("previewPage", () => {
  it("finds a page by its slug", () => {
    expect(previewPage(PAGES, "services")).toEqual({
      page: { slug: "services", label: "Services" },
      found: true,
    });
  });

  it("shows the home page when none is named", () => {
    expect(previewPage(PAGES, undefined)).toEqual({
      page: { slug: "", label: "Home" },
      found: true,
    });
  });

  it.each(["gone", "constructor", "__proto__"])(
    "falls back to the home page for %j, and says so",
    (slug) => {
      expect(previewPage(PAGES, slug)).toEqual({
        page: { slug: "", label: "Home" },
        found: false,
      });
    },
  );

  it("has no page for a file without pages", () => {
    expect(previewPage([], "").page).toBeUndefined();
  });
});

describe("the preview's addresses", () => {
  const SITE = "8d1c5a7e-3b2f-4c69-a0d4-5e6f7a8b9c0d";
  const VERSION = "c4b3a291-8f7e-4d6c-b5a4-93827160f5e4";

  it("put the page and width in the query, encoded", () => {
    expect(sitePreviewHref(SITE, "our work", 768)).toBe(
      `/sites/${SITE}?page=our+work&width=768`,
    );
    expect(sitePreviewHref(SITE, "", 375, "page:")).toBe(
      `/sites/${SITE}?part=page%3A&page=&width=375`,
    );
    expect(previewFrameHref(SITE, VERSION, "", 375)).toBe(
      `/api/sites/${SITE}/frame/${VERSION}?page=&width=375`,
    );
  });

  it("know the frame's path, and nothing else as it", () => {
    expect(isPreviewFrame(`/api/sites/${SITE}/frame/${VERSION}`)).toBe(true);
    for (const path of [
      `/sites/${SITE}`,
      `/api/sites/${SITE}/frame`,
      `/api/sites/${SITE}/frame/${VERSION}/x`,
      `/x/api/sites/${SITE}/frame/${VERSION}`,
    ]) {
      expect(isPreviewFrame(path)).toBe(false);
    }
  });
});
