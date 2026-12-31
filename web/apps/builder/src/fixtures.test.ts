// @vitest-environment jsdom
/**
 * The fixture sites in `fixtures/sites/`: each builds in publish mode, from
 * its committed media, through the real Python validation, into a site where
 * every local address leads to a file.
 */
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { scriptProblems } from "@taban/sections/script-check";
import type { SiteFile } from "@taban/site-types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildSite } from "./build.ts";
import { domScan } from "./dom-links.ts";
import { scanPage } from "./links.ts";

// These tests build whole sites: Python validation, image encoding and
// dozens of pages. On a loaded or two-core machine one build can pass
// Vitest's default five seconds, so they get room.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FIXTURES = join(root, "fixtures/sites");
const slugs = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-fixtures-"));
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

/** The file a local address names: a folder's address is its index.html. */
function fileFor(address: string): string {
  const path = address.split("#")[0]?.split("?")[0] ?? "";
  const trimmed = path.replace(/^\//, "");
  return trimmed === "" || trimmed.endsWith("/")
    ? `${trimmed}index.html`
    : trimmed;
}

it("there are six fixture sites", () => {
  expect(slugs).toEqual([
    "clovermint-lawn-co",
    "copperlark-plumbing",
    "fern-and-fade-studio",
    "ironquill-barbers",
    "lumenpetal-nail-studio",
    "quillfeather-kitchen",
  ]);
});

describe.each(slugs)("%s", (slug) => {
  const site = JSON.parse(
    readFileSync(join(FIXTURES, slug, "site.json"), "utf8"),
  ) as SiteFile;
  const baseUrl = `https://${slug}.example`;
  let out: string;
  let files: readonly string[];
  const pages = new Map<string, Document>();

  beforeAll(async () => {
    const result = await buildSite({
      sitePath: join(FIXTURES, slug, "site.json"),
      mediaDir: join(FIXTURES, slug, "media"),
      outDir: join(work, slug),
      baseUrl,
      year: 2026,
    });
    out = result.outDir;
    files = result.files;
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      pages.set(
        file,
        new DOMParser().parseFromString(
          readFileSync(join(out, file), "utf8"),
          "text/html",
        ),
      );
    }
  });

  it("builds every page in publish mode, with no placeholder badge", () => {
    expect([...pages.keys()].sort()).toEqual(
      site.pages
        .map((page) =>
          page.slug === "" ? "index.html" : `${page.slug}/index.html`,
        )
        .sort(),
    );
    expect(site.pages.length).toBeGreaterThanOrEqual(2);
    expect(site.pages.length).toBeLessThanOrEqual(3);
    for (const doc of pages.values()) {
      expect(doc.querySelector("[data-placeholder]")).toBeNull();
    }
  });

  it("writes the sitemap, robots.txt and the icon", () => {
    expect(files).toContain("favicon.svg");
    expect(readFileSync(join(out, "robots.txt"), "utf8")).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${baseUrl}/sitemap.xml\n`,
    );
    const sitemap = readFileSync(join(out, "sitemap.xml"), "utf8");
    expect(sitemap.match(/<loc>[^<]+<\/loc>/g)).toEqual(
      site.pages.map(
        (page) =>
          `<loc>${baseUrl}/${page.slug === "" ? "" : `${page.slug}/`}</loc>`,
      ),
    );
  });

  it("leads to a file from every local link, image, video and icon", () => {
    let followed = 0;
    for (const [file, doc] of pages) {
      const addresses: string[] = [];
      for (const element of doc.querySelectorAll("[href], [src], [poster]")) {
        for (const name of ["href", "src", "poster"]) {
          const value = element.getAttribute(name);
          if (value !== null) addresses.push(value);
        }
      }
      for (const element of doc.querySelectorAll("[srcset], [imagesrcset]")) {
        const set =
          element.getAttribute("srcset") ?? element.getAttribute("imagesrcset");
        for (const source of (set ?? "").split(", ")) {
          addresses.push(source.split(" ")[0] ?? "");
        }
      }

      for (const address of addresses) {
        if (address.startsWith("#")) {
          // A link within the page: its target must be on the page.
          expect(
            doc.getElementById(address.slice(1)),
            `${file}: ${address}`,
          ).not.toBeNull();
        } else if (address.startsWith("/")) {
          const target = fileFor(address);
          expect(files, `${file}: ${address}`).toContain(target);
          const fragment = address.split("#")[1];
          if (fragment !== undefined) {
            expect(
              pages.get(target)?.getElementById(fragment),
              `${file}: ${address}`,
            ).not.toBeNull();
          }
          followed += 1;
        } else {
          // Everything else leaves the site: a phone number, a reserved
          // example domain, the maps search for the business's own
          // address, or the one fictional YouTube video a video section
          // links to. Nothing is relative to the page.
          expect(address, `${file}: ${address}`).toMatch(
            /^(tel:\+155555501\d\d$|https:\/\/[a-z0-9.-]+\.example\/|https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=[^&]+$|https:\/\/www\.youtube\.com\/watch\?v=FICTIONAL01$)/,
          );
        }
      }
    }
    expect(followed).toBeGreaterThan(10);
  });

  it("has every address and id the link check reads, as a full HTML parser reads them", () => {
    for (const file of pages.keys()) {
      const html = readFileSync(join(out, file), "utf8");
      const ours = scanPage(html);
      const parser = domScan(html);

      expect(ours.addresses, file).toEqual(parser.addresses);
      expect([...ours.ids].sort(), file).toEqual([...parser.ids].sort());
      expect(ours.addresses.length, file).toBeGreaterThan(5);
    }
  });

  it("loads nothing from another host: every source, poster and track is the site's own", () => {
    for (const [file, doc] of pages) {
      // A booking frame has no address of its own: it holds a panel, and
      // loads the booking page only when the visitor follows its button.
      for (const frame of doc.querySelectorAll("iframe")) {
        expect(frame.hasAttribute("src"), file).toBe(false);
        const panel = new DOMParser().parseFromString(
          frame.getAttribute("srcdoc") ?? "",
          "text/html",
        );
        expect(
          panel.querySelector("[src], script, link, iframe"),
          file,
        ).toBeNull();
        expect(panel.querySelector("a")?.getAttribute("href"), file).toBe(
          site.business.booking_url,
        );
        expect(panel.querySelector("a")?.getAttribute("target"), file).toBe(
          "_self",
        );
      }
      for (const element of doc.querySelectorAll(
        "img, video, source, track, script, link, iframe",
      )) {
        for (const name of ["src", "poster"]) {
          const address = element.getAttribute(name);
          if (address !== null) expect(address, file).toMatch(/^\//);
        }
        for (const name of ["srcset", "imagesrcset"]) {
          for (const entry of (element.getAttribute(name) ?? "").split(",")) {
            if (entry.trim() !== "") expect(entry.trim(), file).toMatch(/^\//);
          }
        }
        // The canonical link names the page itself: a browser never fetches
        // it, and the next test checks it.
        if (
          element.tagName === "LINK" &&
          element.getAttribute("rel") !== "canonical"
        ) {
          // A preload or the icon: an address in the site, or an image
          // preload's srcset (checked above).
          const href = element.getAttribute("href");
          expect(href ?? element.getAttribute("imagesrcset"), file).toMatch(
            /^\//,
          );
        }
      }
    }
  });

  it("names every page's own address, the sitemap's, in its canonical link and og:url", () => {
    const sitemap = readFileSync(join(out, "sitemap.xml"), "utf8");
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (match) => match[1],
    );
    const canonicals = site.pages.map((page) => {
      const file = page.slug === "" ? "index.html" : `${page.slug}/index.html`;
      const doc = pages.get(file);
      const links = doc?.querySelectorAll('link[rel="canonical"]') ?? [];
      const urls = doc?.querySelectorAll('meta[property="og:url"]') ?? [];

      expect(links, file).toHaveLength(1);
      expect(urls, file).toHaveLength(1);
      expect(links[0]?.parentElement?.tagName, file).toBe("HEAD");
      const href = links[0]?.getAttribute("href");
      expect(urls[0]?.getAttribute("content"), file).toBe(href);
      // No fixture names a link-preview image.
      expect(
        doc?.querySelectorAll('meta[property="og:image"]'),
        file,
      ).toHaveLength(0);
      return href;
    });

    expect(canonicals).toEqual(listed);
    expect(canonicals[0]).toBe(`${baseUrl}/`);
  });

  it("describes the business to search engines on every page, with nothing it never states", () => {
    for (const [file, doc] of pages) {
      const block = doc.head.querySelector("script[data-structured-data]");
      const text = block?.textContent ?? "null";
      const data = JSON.parse(text) as Readonly<Record<string, unknown>>;

      expect(data, file).toMatchObject({
        "@context": "https://schema.org",
        name: site.business.name,
        url: `${baseUrl}/`,
      });
      expect("address" in data, file).toBe(site.business.serves !== "on_site");
      expect(text, file).not.toMatch(
        /"(aggregateRating|review|priceRange|makesOffer|image|logo|award|foundingDate)"/,
      );
    }
  });

  it("sends the hero video script only on a page whose cover hero has a background video", () => {
    for (const [file, doc] of pages) {
      const scripts = doc.querySelectorAll("script");
      expect(
        (readFileSync(join(out, file), "utf8").match(/<script/gi) ?? []).length,
        file,
      ).toBe(scripts.length);
      const background = doc.querySelector("video[data-hero-video]");
      // Beside it, the one data block in the head, and nothing else.
      expect(
        scriptProblems(doc, {
          heroVideo: background !== null,
          structuredData: true,
        }),
        file,
      ).toEqual([]);
      expect(scripts.length, file).toBe(background === null ? 1 : 2);
      if (background !== null) {
        const script = doc.querySelector("script[data-hero-video]");
        expect(script?.hasAttribute("src"), file).toBe(false);
        expect(
          new TextEncoder().encode(script?.textContent ?? "").byteLength,
          file,
        ).toBeLessThan(1024);
      }
    }
  });

  it("links the icon and gives every image width, height and alt", () => {
    for (const doc of pages.values()) {
      expect(
        doc.head.querySelector('link[rel="icon"]')?.getAttribute("href"),
      ).toBe("/favicon.svg");
      for (const image of doc.querySelectorAll("img")) {
        expect(Number(image.getAttribute("width"))).toBeGreaterThan(0);
        expect(Number(image.getAttribute("height"))).toBeGreaterThan(0);
        expect(image.getAttribute("alt")).toBeTruthy();
      }
    }
  });

  it("links to directions only where customers visit, and loads nothing from a maps host", () => {
    const visited = site.business.serves !== "on_site";
    for (const [file, doc] of pages) {
      const directions = [...doc.querySelectorAll("a")].filter((link) =>
        link.textContent.includes("Get directions"),
      );
      if (!visited) {
        expect(directions, file).toEqual([]);
        // An on_site business's address is never on the page at all.
        expect(doc.querySelector("address"), file).toBeNull();
        continue;
      }
      expect(directions.length, file).toBeGreaterThan(0);
      for (const link of directions) {
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        expect(link.getAttribute("href")).toMatch(
          /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/,
        );
      }
      // Fetched by the page itself: nothing from any maps host.
      for (const element of doc.querySelectorAll(
        "img, iframe, script, link, video, source",
      )) {
        for (const name of ["src", "href", "srcset", "poster"]) {
          expect(element.getAttribute(name) ?? "", file).not.toMatch(
            /maps|google/,
          );
        }
      }
    }
  });
});
