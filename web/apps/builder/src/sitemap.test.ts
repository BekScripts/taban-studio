import { describe, expect, it } from "vitest";

import { robotsTxt, sitemapXml } from "./sitemap.ts";

describe("sitemapXml", () => {
  it("lists each page under the base URL, the home page at the root", () => {
    expect(sitemapXml("https://fictional.example", ["", "contact"])).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        "  <url><loc>https://fictional.example/</loc></url>",
        "  <url><loc>https://fictional.example/contact/</loc></url>",
        "</urlset>",
        "",
      ].join("\n"),
    );
  });

  it("escapes the address", () => {
    expect(sitemapXml("https://fictional.example/a&b", [""])).toContain(
      "<loc>https://fictional.example/a&amp;b/</loc>",
    );
  });
});

describe("robotsTxt", () => {
  it("allows everything and names the sitemap when published", () => {
    expect(robotsTxt("publish", "https://fictional.example")).toBe(
      "User-agent: *\nAllow: /\n\nSitemap: https://fictional.example/sitemap.xml\n",
    );
  });

  it("disallows everything in preview, with or without a base URL", () => {
    expect(robotsTxt("preview", null)).toBe("User-agent: *\nDisallow: /\n");
    expect(robotsTxt("preview", "https://fictional.example")).toBe(
      "User-agent: *\nDisallow: /\n",
    );
  });
});
