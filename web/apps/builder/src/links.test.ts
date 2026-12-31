/**
 * The link check, on small hand-made pages: every rule, each alone. The nav
 * case runs on the Copperlark Plumbing fixture's real pages, with one page
 * left out: a valid site file can't link to a page the build doesn't write,
 * so the check is proven on the files instead.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { RenderMode } from "@taban/sections";
import type { SiteFile } from "@taban/site-types";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildSite } from "./build.ts";
import { checkLinks, scanPage, srcsetAddresses } from "./links.ts";
import type { OutputFile } from "./media.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FIXTURE = join(root, "fixtures/sites/copperlark-plumbing");
const BASE_URL = "https://copperlark-plumbing.example";
const site = JSON.parse(
  readFileSync(join(FIXTURE, "site.json"), "utf8"),
) as SiteFile;

const encoder = new TextEncoder();

/** A page with the given body, and an id on its main element. */
function page(path: string, body: string): OutputFile {
  return {
    path,
    bytes: encoder.encode(
      `<!doctype html><html><head><title>T</title></head><body><main id="main">${body}</main></body></html>`,
    ),
  };
}

/** The fixture's three pages and a few files, each page holding `body`. */
function siteWith(
  home: string,
  services = "",
  contact = '<section id="quote-form"></section>',
): OutputFile[] {
  return [
    page("index.html", home),
    page("services/index.html", services),
    page("contact/index.html", contact),
    { path: "favicon.svg", bytes: encoder.encode("<svg/>") },
    { path: "media/van-480.webp", bytes: new Uint8Array(1) },
    { path: "media/van-800.webp", bytes: new Uint8Array(1) },
  ];
}

function check(
  files: readonly OutputFile[],
  mode: RenderMode = "publish",
): ReturnType<typeof checkLinks> {
  return checkLinks(files, { site, mode, baseUrl: BASE_URL });
}

describe("addresses that lead somewhere real", () => {
  it.each([
    ["a page", '<a href="/services/">Services</a>'],
    ["the home page", '<a href="/">Home</a>'],
    ["a page without its slash", '<a href="/services">Services</a>'],
    ["an id on the page", '<a href="#main">Skip</a>'],
    ["an id on another page", '<a href="/contact/#quote-form">Quote</a>'],
    ["a file", '<link rel="icon" href="/favicon.svg"/>'],
    ["a query on a page", '<a href="/services/?a=1&amp;b=2">S</a>'],
    [
      "an address on the site's own base URL",
      `<a href="${BASE_URL}/contact/#quote-form">Q</a>`,
    ],
    ["a phone number", '<a href="tel:+15555550111">Call</a>'],
    ["an email address", '<a href="mailto:jobs@copperlark.example">Mail</a>'],
    ["another site, not fetched", '<a href="https://social.example/x">F</a>'],
    [
      "every srcset candidate",
      '<img src="/media/van-800.webp" srcSet="/media/van-480.webp 480w, /media/van-800.webp 800w" alt="Van"/>',
    ],
    ["a style's url()", "<style>a{background:url(/favicon.svg)}</style>"],
    [
      "a style attribute's url()",
      "<div style=\"background:url('/favicon.svg')\"></div>",
    ],
    ["a bare '#'", '<a href="#">Top</a>'],
  ])("%s passes", (_, body) => {
    expect(check(siteWith(body))).toEqual([]);
  });

  it("reads nothing in a script or a comment", () => {
    const body =
      '<!-- <a href="http://old.example/"> --><script type="application/ld+json">{"url":"http://x.example/"}</script>';

    expect(check(siteWith(body))).toEqual([]);
  });
});

describe("broken addresses", () => {
  it.each([
    [
      "a page the build didn't write",
      '<a href="/about/">About</a>',
      'The address "/about/" on / leads to no file in the build (about/index.html).',
    ],
    [
      "a missing file",
      '<img src="/media/van-1600.webp" alt="Van"/>',
      'The address "/media/van-1600.webp" on / leads to no file in the build (media/van-1600.webp).',
    ],
    [
      "a canonical link to a page the build didn't write",
      `<link rel="canonical" href="${BASE_URL}/about/"/>`,
      `The address "${BASE_URL}/about/" on / leads to no file in the build (about/index.html).`,
    ],
    [
      "an og:url to a page the build didn't write",
      `<meta property="og:url" content="${BASE_URL}/about/"/>`,
      `The address "${BASE_URL}/about/" on / leads to no file in the build (about/index.html).`,
    ],
    [
      "a missing id on the page",
      '<a href="#quote">Quote</a>',
      'The address "#quote" on / names "#quote", but no element on its own page has that id.',
    ],
    [
      "a missing id on another page",
      '<a href="/contact/#quote">Quote</a>',
      'The address "/contact/#quote" on / names "#quote", but no element on /contact/ has that id.',
    ],
    [
      "an http: address",
      '<a href="http://social.example/x">F</a>',
      'The address "http://social.example/x" on / is an http: address: use https:.',
    ],
    [
      "an address with no scheme of its own",
      '<img src="//cdn.example/van.webp" alt="Van"/>',
      'The address "//cdn.example/van.webp" on / has no scheme of its own: write it with https:.',
    ],
    [
      "another scheme",
      '<a href="javascript:alert(1)">X</a>',
      'The address "javascript:alert(1)" on / uses "javascript:", which a published site never links to.',
    ],
    ["an empty address", '<a href="">X</a>', 'The address "" on / is empty.'],
    [
      "a phone number where the page loads a file",
      '<img src="tel:+15555550111" alt="Van"/>',
      'The address "tel:+15555550111" on / is a tel: address where the page loads a file.',
    ],
    [
      "a missing srcset candidate",
      '<img src="/media/van-800.webp" srcSet="/media/van-480.webp 480w, /media/van-960.webp 960w" alt="Van"/>',
      'The address "/media/van-960.webp" on / leads to no file in the build (media/van-960.webp).',
    ],
    [
      "a missing file on the site's base URL",
      `<meta property="og:image" content="${BASE_URL}/media/share.webp"/>`,
      `The address "${BASE_URL}/media/share.webp" on / leads to no file in the build (media/share.webp).`,
    ],
    [
      "an http: link in a frame's srcdoc",
      '<iframe srcDoc="&lt;a href=&quot;http://book.example/&quot;&gt;Book&lt;/a&gt;"></iframe>',
      'The address "http://book.example/" on / is an http: address: use https:.',
    ],
  ])("%s is refused, alone", (_, body, message) => {
    expect(check(siteWith(body))).toEqual([
      { code: "link.broken", location: "pages[0]", message },
    ]);
  });

  it("gives one reason for an address broken on every page, naming each page", () => {
    const quote = '<a href="#quote">Quote</a>';

    expect(check(siteWith(quote, quote, quote))).toEqual([
      {
        code: "link.broken",
        location: "pages[0]",
        message:
          'The address "#quote" on /, /services/ and /contact/ names "#quote", but no element on its own page has that id.',
      },
    ]);
  });

  it("checks a fragment on each page it is on: fine on one, broken on another", () => {
    const quote = '<a href="#quote-form">Quote</a>';

    expect(
      check(siteWith("", quote, `<p id="quote-form"></p>${quote}`)),
    ).toEqual([
      {
        code: "link.broken",
        location: "pages[1]",
        message:
          'The address "#quote-form" on /services/ names "#quote-form", but no element on its own page has that id.',
      },
    ]);
  });
});

describe("data: addresses", () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";

  it.each([
    ["src", `<img src="${image}" alt="Van"/>`],
    [
      "srcset",
      `<img src="/media/van-480.webp" srcSet="${image} 1x" alt="Van"/>`,
    ],
    ["poster", `<video src="/media/van-480.webp" poster="${image}"></video>`],
    ["a style's url()", `<style>a{background:url("${image}")}</style>`],
  ])("a preview's stand-in image is allowed in %s", (_, body) => {
    expect(check(siteWith(body), "preview")).toEqual([]);
  });

  it.each([
    ["an image in a publish build", "publish", `<img src="${image}" alt="V"/>`],
    ["an image in an href", "preview", `<a href="${image}">V</a>`],
    ["a video", "preview", '<video src="data:video/mp4,"></video>'],
    ["a page", "preview", '<img src="data:text/html,hello" alt="V"/>'],
  ] as const)("%s is refused", (_, mode, body) => {
    const reasons = check(siteWith(body), mode);

    expect(reasons.map((reason) => reason.code)).toEqual(["link.broken"]);
    expect(reasons[0]?.message).toMatch(
      /is a data: address, allowed only for a preview's stand-in images\.$/,
    );
  });
});

describe("the tokenizer", () => {
  it("reads quoted, unquoted and entity-coded attributes, in any case", () => {
    const scan = scanPage(
      `<A HREF=/services/ ID=top>x</A><img src='/a&#x2F;b.webp' srcset="/c.webp 1x,/d.webp 2x"><a href="/e?x=1&amp;y=2">`,
    );

    expect(scan.addresses).toEqual([
      { attribute: "href", value: "/services/" },
      { attribute: "src", value: "/a/b.webp" },
      { attribute: "srcset", value: "/c.webp" },
      { attribute: "srcset", value: "/d.webp" },
      { attribute: "href", value: "/e?x=1&y=2" },
    ]);
    expect([...scan.ids]).toEqual(["top"]);
  });

  it("splits a srcset as the HTML standard does, keeping a comma inside an address", () => {
    expect(
      srcsetAddresses("data:image/svg+xml,%3Csvg%3E 1x, /b.webp 2x,/c.webp,"),
    ).toEqual(["data:image/svg+xml,%3Csvg%3E", "/b.webp", "/c.webp"]);
  });
});

describe("the Copperlark Plumbing fixture with one page left out", () => {
  let work: string;
  let files: OutputFile[];

  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), "taban-links-"));
    const result = await buildSite({
      sitePath: join(FIXTURE, "site.json"),
      mediaDir: join(FIXTURE, "media"),
      outDir: join(work, "out"),
      baseUrl: BASE_URL,
      year: 2026,
    });
    files = await Promise.all(
      result.files.map(async (path) => ({
        path,
        bytes: await readFile(join(result.outDir, path)),
      })),
    );
  });

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it("passes whole", () => {
    expect(check(files)).toEqual([]);
  });

  it("refuses the nav link to the page the build didn't write, once", () => {
    const without = files.filter((file) => file.path !== "services/index.html");

    expect(check(without)).toEqual([
      {
        code: "link.broken",
        location: "pages[0]",
        message:
          'The address "/services/" on / and /contact/ leads to no file in the build (services/index.html).',
      },
    ]);
  });
});
