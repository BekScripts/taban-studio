// @vitest-environment jsdom
/**
 * The build, end to end: a sample site file and a small fictional media set
 * (flat-colour images made here, and a few bytes standing in for a video)
 * into an output folder. jsdom is here only to parse the output.
 */
import { existsSync, readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { scriptProblems } from "@taban/sections/script-check";
import type { SiteFile } from "@taban/site-types";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildSite } from "./build.ts";
import type { BuildOptions } from "./build.ts";
import { BuildError } from "./errors.ts";
import { BUDGETS, STAND_IN_VIDEO } from "./media.ts";
import { validateWithPython } from "./validate.ts";

// These tests build whole sites: Python validation, image encoding and
// dozens of pages. On a loaded or two-core machine one build can pass
// Vitest's default five seconds, so they get room.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const EXAMPLES = join(root, "contracts/examples");
const FULL = join(EXAMPLES, "valid/full.json");
const MINIMAL = join(EXAMPLES, "valid/minimal.json");
const BASE_URL = "https://fictional-falls.example";

let work: string;
let media: string;
let count = 0;

/** A fresh output path that does not exist yet. */
function freshOut(): string {
  count += 1;
  return join(work, `out-${String(count)}`);
}

async function flatImage(
  path: string,
  width: number,
  height: number,
  background: string,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toFile(path);
}

/** Reads the sample as it is: for tests that are not about validation. */
const readAsIs = (path: string): Promise<SiteFile> =>
  readFile(path, "utf8").then((text) => JSON.parse(text) as SiteFile);

/** A site file changed in the test, in place of validating a file. */
function siteFrom(
  path: string,
  change: (site: SiteFile) => void,
): () => Promise<SiteFile> {
  return async () => {
    const site = await readAsIs(path);
    change(site);
    return site;
  };
}

/** The full sample with its placeholders filled in, so it can publish. */
const publishable = (change: (site: SiteFile) => void = () => undefined) =>
  siteFrom(FULL, (site) => {
    const text = JSON.stringify(site).replaceAll(
      /\{"placeholder":true,"note":"[^"]*"\}/g,
      '"Filled in for the test"',
    );
    Object.assign(site, JSON.parse(text) as SiteFile);
    change(site);
  });

/** The full sample with van-tour's captions at another key. */
const withCaptionsKey = (key: string) =>
  siteFrom(FULL, (site) => {
    for (const asset of site.media ?? []) {
      if (asset.kind === "video" && asset.captions) {
        asset.captions.storage_key = key;
      }
    }
  });

function preview(overrides: Partial<BuildOptions> = {}): BuildOptions {
  return {
    sitePath: FULL,
    mediaDir: media,
    outDir: freshOut(),
    mode: "preview",
    year: 2026,
    validate: readAsIs,
    ...overrides,
  };
}

async function listFiles(folder: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await listFiles(join(folder, entry.name), path)));
    } else {
      files.push(path);
    }
  }
  return files.sort();
}

function parse(file: string): Document {
  return new DOMParser().parseFromString(
    readFileSync(file, "utf8"),
    "text/html",
  );
}

/** What is in the work folder besides the media: no build may leave more. */
async function leftovers(): Promise<string[]> {
  return (await readdir(work)).filter(
    (name) => name !== "media" && name !== "outside" && !/^out-\d+$/.test(name),
  );
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-builder-"));
  media = join(work, "media");
  const folder = join(media, "examples/fictional-falls");
  await flatImage(join(folder, "van.jpg"), 1600, 1067, "#7a8ca8");
  await flatImage(join(folder, "drain.jpg"), 1200, 800, "#6f9a68");
  await flatImage(join(folder, "team.jpg"), 1200, 1200, "#b98a6c");
  await flatImage(join(folder, "ada.jpg"), 800, 800, "#a88a7a");
  await flatImage(join(folder, "bo.jpg"), 800, 1000, "#8a7aa8");
  await flatImage(join(folder, "drain-before.jpg"), 1200, 900, "#7a6a5a");
  await flatImage(join(folder, "drain-after.jpg"), 1200, 900, "#5a7a6a");
  await writeFile(
    join(folder, "van-tour.mp4"),
    "fictional test media, not a video\n",
  );
  await writeFile(
    join(folder, "van-tour.en.vtt"),
    "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nA fictional van tour.\n",
  );
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe("a preview build of the full sample", () => {
  let out: string;
  let files: readonly string[];

  beforeAll(async () => {
    const result = await buildSite(preview());
    out = result.outDir;
    files = result.files;
  });

  it("writes every page, the media it uses and robots.txt, and no sitemap", async () => {
    expect(await listFiles(out)).toEqual(files);
    expect(
      files.filter(
        (file) => !file.startsWith("media/") && !file.startsWith("fonts/"),
      ),
    ).toEqual([
      "contact/index.html",
      "favicon.svg",
      "index.html",
      "robots.txt",
    ]);
    // full.json is in the clean theme: one font file, Inter.
    expect(
      files
        .filter((file) => file.startsWith("fonts/"))
        .map((file) => file.replace(/-[0-9a-f]{8}\./, "-HASH.")),
    ).toEqual(["fonts/inter-HASH.woff2"]);
    expect(
      files
        .filter((file) => file.startsWith("media/"))
        .map((file) => file.replace(/-[0-9a-f]{8}\./, "-HASH."))
        .sort(),
    ).toEqual([
      "media/drain-after-1200-HASH.webp",
      "media/drain-after-480-HASH.webp",
      "media/drain-after-800-HASH.webp",
      "media/drain-before-1200-HASH.webp",
      "media/drain-before-480-HASH.webp",
      "media/drain-before-800-HASH.webp",
      "media/drain-photo-1200-HASH.webp",
      "media/drain-photo-480-HASH.webp",
      "media/drain-photo-800-HASH.webp",
      "media/member-ada-480-HASH.webp",
      "media/member-ada-800-HASH.webp",
      "media/member-bo-480-HASH.webp",
      "media/member-bo-800-HASH.webp",
      "media/team-photo-1200-HASH.webp",
      "media/team-photo-480-HASH.webp",
      "media/team-photo-800-HASH.webp",
      "media/van-photo-1200-HASH.webp",
      "media/van-photo-1600-HASH.webp",
      "media/van-photo-480-HASH.webp",
      "media/van-photo-800-HASH.webp",
      "media/van-tour-HASH.mp4",
      "media/van-tour-captions-HASH.vtt",
    ]);
  });

  it("tells every crawler to stay out", async () => {
    expect(await readFile(join(out, "robots.txt"), "utf8")).toBe(
      "User-agent: *\nDisallow: /\n",
    );
  });

  it("shows placeholders as badges", () => {
    expect(
      parse(join(out, "index.html")).querySelector("[data-placeholder]"),
    ).not.toBeNull();
  });

  it("gives each page its own title and description", () => {
    const site = JSON.parse(readFileSync(FULL, "utf8")) as SiteFile;
    for (const page of site.pages) {
      const doc = parse(join(out, page.slug, "index.html"));
      expect(doc.title).toBe(page.seo.title);
      expect(
        doc.querySelector('meta[name="description"]')?.getAttribute("content"),
      ).toBe(page.seo.description);
    }
  });

  it("has no script in any file", async () => {
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      const html = await readFile(join(out, file), "utf8");
      expect(html).not.toMatch(/<script/i);
      expect(parse(join(out, file)).querySelector("script")).toBeNull();
    }
    expect(files.filter((file) => /\.(m?js|json)$/.test(file))).toEqual([]);
  });

  it("gives every image width, height, alt and files that exist", () => {
    let images = 0;
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      for (const image of parse(join(out, file)).querySelectorAll("img")) {
        images += 1;
        expect(Number(image.getAttribute("width"))).toBeGreaterThan(0);
        expect(Number(image.getAttribute("height"))).toBeGreaterThan(0);
        expect(image.hasAttribute("alt")).toBe(true);
        expect(image.getAttribute("sizes")).toBeTruthy();
        const sources = (image.getAttribute("srcset") ?? "")
          .split(", ")
          .map((source) => source.split(" ")[0] ?? "");
        expect(sources.length).toBeGreaterThan(1);
        for (const source of [image.getAttribute("src") ?? "", ...sources]) {
          expect(source).toMatch(/^\/media\/[a-z0-9-]+\.webp$/);
          expect(files).toContain(source.slice(1));
        }
      }
    }
    expect(images).toBeGreaterThan(0);
  });

  it("keeps the image's shape in its width and height", () => {
    const hero = parse(join(out, "index.html")).querySelector("#hero img");

    // The hero is split in the sample: half the screen from md up.
    expect(hero?.getAttribute("sizes")).toBe("(min-width: 48rem) 50vw, 100vw");
    expect(hero?.getAttribute("width")).toBe("1600");
    expect(hero?.getAttribute("height")).toBe("1067");
    expect(hero?.getAttribute("srcset")).toMatch(
      /^\/media\/van-photo-480-\w+\.webp 480w, \/media\/van-photo-800-\w+\.webp 800w, \/media\/van-photo-1200-\w+\.webp 1200w, \/media\/van-photo-1600-\w+\.webp 1600w$/,
    );
  });

  it("keeps the hero image eager with high priority, and every other lazy", () => {
    const images = [...parse(join(out, "index.html")).querySelectorAll("img")];
    const eager = images.filter(
      (image) => image.getAttribute("loading") === "eager",
    );

    expect(eager).toHaveLength(1);
    expect(eager[0]?.closest("section")?.id).toBe("hero");
    expect(eager[0]?.getAttribute("fetchpriority")).toBe("high");
    expect(images.length).toBeGreaterThan(1);
  });

  it("copies the video byte for byte and resolves its poster at the width the gallery draws it", async () => {
    const video = parse(join(out, "index.html")).querySelector(
      "#gallery video",
    );
    const src = video?.getAttribute("src") ?? "";

    expect(src).toMatch(/^\/media\/van-tour-[0-9a-f]{8}\.mp4$/);
    expect(await readFile(join(out, src), "utf8")).toBe(
      "fictional test media, not a video\n",
    );
    expect(video?.getAttribute("poster")).toMatch(
      /^\/media\/van-photo-800-\w+\.webp$/,
    );
    expect(files).toContain((video?.getAttribute("poster") ?? "").slice(1));
  });

  it("writes WebP with no metadata", async () => {
    const image = files.find((file) => file.endsWith(".webp")) ?? "";
    const metadata = await sharp(join(out, image)).metadata();

    expect(metadata.format).toBe("webp");
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
  });

  it("is byte-identical when built again from the same input", async () => {
    const again = await buildSite(preview());

    expect(again.files).toEqual(files);
    for (const file of files) {
      const [first, second] = await Promise.all([
        readFile(join(out, file)),
        readFile(join(again.outDir, file)),
      ]);
      expect(first.equals(second), file).toBe(true);
    }
  });
});

describe("a build for a preview link", () => {
  const banner = "Preview by Taban Digital";
  const robots = 'meta[name="robots"]';
  let linked: Awaited<ReturnType<typeof buildSite>>;
  let team: Awaited<ReturnType<typeof buildSite>>;

  beforeAll(async () => {
    linked = await buildSite(preview({ previewLink: true }));
    team = await buildSite(preview());
  });

  it("adds only _headers to the files of a team preview", () => {
    expect(linked.files).toEqual(
      [...team.files, "_headers"].sort((a, b) => (a < b ? -1 : 1)),
    );
  });

  it("asks the host for noindex and no-referrer on every path, exactly", async () => {
    expect(await readFile(join(linked.outDir, "_headers"), "utf8")).toBe(
      "/*\n  X-Robots-Tag: noindex\n  Referrer-Policy: no-referrer\n",
    );
  });

  it("puts the banner and the robots tag on every page", () => {
    const pages = linked.files.filter((file) => file.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      const doc = parse(join(linked.outDir, page));
      expect(doc.body.textContent, page).toContain(banner);
      expect(doc.querySelector(robots)?.getAttribute("content"), page).toBe(
        "noindex, nofollow",
      );
    }
  });

  it("keeps crawlers out and has no sitemap and no script", async () => {
    expect(await readFile(join(linked.outDir, "robots.txt"), "utf8")).toBe(
      "User-agent: *\nDisallow: /\n",
    );
    expect(linked.files).not.toContain("sitemap.xml");
    for (const page of linked.files.filter((file) => file.endsWith(".html"))) {
      expect(await readFile(join(linked.outDir, page), "utf8")).not.toMatch(
        /<script/i,
      );
    }
  });

  it("leaves a team preview without the banner, the tag or the headers", () => {
    expect(team.files).not.toContain("_headers");
    for (const page of team.files.filter((file) => file.endsWith(".html"))) {
      const doc = parse(join(team.outDir, page));
      expect(doc.body.textContent, page).not.toContain(banner);
      expect(doc.querySelector(robots), page).toBeNull();
    }
  });

  it("builds the same bytes as a plain preview when it is off", async () => {
    const off = await buildSite(preview({ previewLink: false }));

    expect(off.files).toEqual(team.files);
    for (const file of team.files) {
      const [first, second] = await Promise.all([
        readFile(join(team.outDir, file)),
        readFile(join(off.outDir, file)),
      ]);
      expect(first.equals(second), file).toBe(true);
    }
  });

  it("is byte-identical when built again", async () => {
    const again = await buildSite(preview({ previewLink: true }));

    expect(again.files).toEqual(linked.files);
    for (const file of linked.files) {
      const [first, second] = await Promise.all([
        readFile(join(linked.outDir, file)),
        readFile(join(again.outDir, file)),
      ]);
      expect(first.equals(second), file).toBe(true);
    }
  });

  it("is refused in publish mode, and writes nothing", async () => {
    const outDir = freshOut();
    const build = buildSite({
      ...preview({ outDir, previewLink: true, validate: publishable() }),
      mode: "publish",
      baseUrl: BASE_URL,
    });

    await expect(build).rejects.toThrow(
      new BuildError(
        "A preview link is for preview builds only: a published site never carries its banner or its headers.",
        { code: "arguments" },
      ),
    );
    expect(existsSync(outDir)).toBe(false);
  });
});

describe("a publish build", () => {
  it("has no _headers, no banner and no robots tag", async () => {
    const { outDir, files } = await buildSite({
      ...preview({ validate: publishable() }),
      mode: "publish",
      baseUrl: BASE_URL,
    });

    expect(files).not.toContain("_headers");
    for (const page of files.filter((file) => file.endsWith(".html"))) {
      const html = await readFile(join(outDir, page), "utf8");
      expect(html, page).not.toContain("Preview by Taban Digital");
      expect(html, page).not.toContain('name="robots"');
    }
  });

  it("of the minimal sample writes its pages, the sitemap and robots.txt", async () => {
    const { outDir, files } = await buildSite({
      sitePath: MINIMAL,
      mediaDir: media,
      outDir: freshOut(),
      baseUrl: `${BASE_URL}/`,
      year: 2026,
      validate: readAsIs,
    });

    expect(
      files.map((file) => file.replace(/-[0-9a-f]{8}\./, "-HASH.")),
    ).toEqual([
      "favicon.svg",
      "fonts/inter-HASH.woff2",
      "index.html",
      "robots.txt",
      "sitemap.xml",
    ]);
    expect(await readFile(join(outDir, "robots.txt"), "utf8")).toBe(
      `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`,
    );
    expect(await readFile(join(outDir, "sitemap.xml"), "utf8")).toContain(
      `<url><loc>${BASE_URL}/</loc></url>`,
    );
    expect(
      parse(join(outDir, "index.html")).querySelector("[data-placeholder]"),
    ).toBeNull();
  });

  it("lists every page in the sitemap, at its address", async () => {
    const { outDir, files } = await buildSite({
      sitePath: FULL,
      mediaDir: media,
      outDir: freshOut(),
      baseUrl: BASE_URL,
      year: 2026,
      validate: publishable(),
    });

    expect(files).toContain("contact/index.html");
    const sitemap = await readFile(join(outDir, "sitemap.xml"), "utf8");
    expect(sitemap.match(/<loc>[^<]+<\/loc>/g)).toEqual([
      `<loc>${BASE_URL}/</loc>`,
      `<loc>${BASE_URL}/contact/</loc>`,
    ]);
    expect(sitemap).not.toMatch(/lastmod/);
  });

  it("stops on a placeholder and names its location; preview allows it", async () => {
    const outDir = freshOut();

    await expect(
      buildSite({
        sitePath: FULL,
        mediaDir: media,
        outDir,
        baseUrl: BASE_URL,
        validate: readAsIs,
      }),
    ).rejects.toThrow(
      new BuildError(
        "Cannot publish: business.service_areas[2] is a placeholder (Owner to confirm the third service area). Fill it in, or pass --preview to build with placeholders shown.",
        { code: "placeholder", location: "business.service_areas[2]" },
      ),
    );
    expect(await listFiles(work)).not.toContain(outDir);
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
    await expect(buildSite(preview())).resolves.toBeDefined();
  });

  it("needs a base URL", async () => {
    await expect(
      buildSite({
        sitePath: MINIMAL,
        mediaDir: media,
        outDir: freshOut(),
        validate: readAsIs,
      }),
    ).rejects.toThrow(/A publish build needs --base-url/);
  });

  it.each([
    "fictional-falls.example",
    "ftp://fictional-falls.example",
    `${BASE_URL}/?a=1`,
    `${BASE_URL}?`,
    `${BASE_URL}/#top`,
    `${BASE_URL}#`,
    `${BASE_URL}/shop`,
    `${BASE_URL}:443`,
    BASE_URL.toUpperCase(),
    ` ${BASE_URL}`,
    "http://fictional-falls.example",
    "https://owner:hunter2@fictional-falls.example",
    "https://xn--bcher-kva.example",
  ])("refuses the base URL %j, and never repeats it", async (baseUrl) => {
    const outDir = freshOut();

    const error = await buildSite({
      sitePath: MINIMAL,
      mediaDir: media,
      outDir,
      baseUrl,
      validate: readAsIs,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BuildError);
    expect((error as BuildError).reasons).toEqual([
      {
        code: "arguments",
        message:
          "--base-url must be exactly an https:// address and its host to publish, such as https://example.com: no path, query, fragment, user name or password, and no international (xn--) name.",
      },
    ]);
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
  });
});

describe("the page head of a publish build", () => {
  const publish = (
    change?: (site: SiteFile) => void,
  ): ReturnType<typeof buildSite> =>
    buildSite({
      sitePath: FULL,
      mediaDir: media,
      outDir: freshOut(),
      baseUrl: BASE_URL,
      year: 2026,
      validate: publishable(change),
    });

  /** The page's `og:image` addresses. */
  const images = (doc: Document): string[] =>
    [...doc.querySelectorAll('meta[property="og:image"]')].map(
      (tag) => tag.getAttribute("content") ?? "",
    );

  /** One more picture, which no section draws, for the contact page's link. */
  const withUnused = (key: string) => (site: SiteFile) => {
    site.media?.push({
      kind: "image",
      id: "share-photo",
      storage_key: key,
      alt: "A fictional van",
      width: 1200,
      height: 800,
    });
    const contact = site.pages.find((page) => page.slug === "contact");
    if (contact !== undefined) contact.seo.image_id = "share-photo";
  };

  it("names the page's address and its link-preview image, a file the build wrote", async () => {
    const { outDir, files, notes } = await publish();
    const home = parse(join(outDir, "index.html"));
    const contact = parse(join(outDir, "contact/index.html"));

    expect(notes).toEqual([]);
    expect(images(home)).toEqual([
      expect.stringMatching(
        /^https:\/\/fictional-falls\.example\/media\/van-photo-1600-[0-9a-f]{8}\.webp$/,
      ),
    ]);
    expect(files).toContain(images(home)[0]?.slice(`${BASE_URL}/`.length));
    expect(images(contact)).toEqual([]);
    expect(
      contact.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    ).toBe(`${BASE_URL}/contact/`);
    for (const doc of [home, contact]) {
      expect(
        scriptProblems(doc, { heroVideo: false, structuredData: true }),
      ).toEqual([]);
    }
  });

  it("writes a link-preview image that no section draws, and never the first pass's address", async () => {
    const before = await publish();
    const after = await publish(
      withUnused("examples/fictional-falls/drain.jpg"),
    );
    const [address = ""] = images(
      parse(join(after.outDir, "contact/index.html")),
    );

    expect(address).toMatch(/\/media\/share-photo-1200-[0-9a-f]{8}\.webp$/);
    expect(
      after.files.filter((file) => !before.files.includes(file)),
    ).toContain(address.slice(`${BASE_URL}/`.length));
    for (const file of after.files.filter((name) => name.endsWith(".html"))) {
      expect(await readFile(join(after.outDir, file), "utf8")).not.toContain(
        "not-yet",
      );
    }
  });

  it("stops the build when that image has no file, naming it", async () => {
    const error = await publish(withUnused("no/such.jpg")).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BuildError);
    expect((error as BuildError).reasons).toEqual([
      {
        code: "media.missing",
        media: "share-photo",
        message:
          'Media "share-photo": no file at "no/such.jpg" in the media folder.',
      },
    ]);
  });

  it("stops the build when that image is over the budget, naming it", async () => {
    // Noise, from a fixed seed: a picture WebP can't make small.
    const width = 1200;
    const height = 800;
    const noise = Buffer.alloc(width * height * 3);
    let seed = 1;
    for (let index = 0; index < noise.length; index += 1) {
      seed = (seed * 16807) % 2147483647;
      noise[index] = seed & 255;
    }
    await mkdir(join(media, "big"), { recursive: true });
    await sharp(noise, { raw: { width, height, channels: 3 } })
      .png()
      .toFile(join(media, "big/noise.png"));

    const error = await publish(withUnused("big/noise.png")).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BuildError);
    expect((error as BuildError).reasons).toHaveLength(1);
    expect((error as BuildError).reasons[0]).toMatchObject({
      code: "media.invalid",
      media: "share-photo",
    });
    expect((error as BuildError).message).toMatch(
      /^Media "share-photo": .* an image may be at most 300 KB at each width/,
    );
  });

  it("is not a preview's, with or without a base URL, http included", async () => {
    // The missing picture would stop a build that asked for it.
    const validate = siteFrom(FULL, withUnused("no/such.jpg"));
    for (const address of [
      {},
      { baseUrl: BASE_URL },
      { baseUrl: "http://fictional-falls.example/shop/" },
    ]) {
      const { outDir, files } = await buildSite(
        preview({ validate, ...address }),
      );
      for (const file of files.filter((name) => name.endsWith(".html"))) {
        expect(await readFile(join(outDir, file), "utf8"), file).not.toMatch(
          /rel="canonical"|og:url|og:image|ld\+json|<script/i,
        );
      }
    }
  });
});

describe("broken links", () => {
  // The minimal sample asking for quotes with no quote form: its buttons
  // lead to "#quote", which no page has.
  const validate = siteFrom(MINIMAL, (site) => {
    site.primary_action = "quote";
  });
  const reason = {
    code: "link.broken",
    location: "pages[0]",
    message:
      'The address "#quote" on / names "#quote", but no element on its own page has that id.',
  };

  it("refuse a publish build, each listed, and write nothing", async () => {
    const outDir = freshOut();

    const error = await buildSite({
      sitePath: MINIMAL,
      mediaDir: media,
      outDir,
      baseUrl: BASE_URL,
      validate,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BuildError);
    expect((error as BuildError).reasons).toEqual([reason]);
    // The message only counts them: the reasons quote the site.
    expect((error as BuildError).message).toBe(
      "Cannot publish: 1 broken link on the pages; the build report lists each. Fix them, or pass --preview to build with them listed as notes.",
    );
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
  });

  it("are a preview's notes, and no file it writes holds one", async () => {
    const result = await buildSite(preview({ sitePath: MINIMAL, validate }));

    expect(result.notes).toEqual([reason]);
    for (const file of result.files) {
      const text = await readFile(join(result.outDir, file), "latin1");
      expect(text, file).not.toContain(reason.message);
      expect(text, file).not.toContain("link.broken");
    }
  });

  it("leave a publish build that has none with no notes", async () => {
    const result = await buildSite({
      sitePath: MINIMAL,
      mediaDir: media,
      outDir: freshOut(),
      baseUrl: BASE_URL,
      validate: readAsIs,
    });

    expect(result.notes).toEqual([]);
  });
});

describe("the copyright year", () => {
  it("comes from the option", async () => {
    const { outDir } = await buildSite(preview({ year: 1999 }));

    expect(
      parse(join(outDir, "index.html")).querySelector("footer")?.textContent,
    ).toContain("© 1999");
  });

  it("must be a four-digit year", async () => {
    await expect(buildSite(preview({ year: Number.NaN }))).rejects.toThrow(
      /is not a four-digit year/,
    );
  });
});

describe("size budgets", () => {
  /** A file of `bytes` bytes at a key inside the media folder. */
  async function fileOf(key: string, bytes: number, start = ""): Promise<void> {
    const path = join(media, key);
    await mkdir(dirname(path), { recursive: true });
    const body = Buffer.alloc(bytes, 0x20);
    body.write(start);
    await writeFile(path, body);
  }

  /** The full sample with van-tour's file (or captions) at another key. */
  const withVideo = (
    change: (
      asset: Extract<NonNullable<SiteFile["media"]>[number], { kind: "video" }>,
    ) => void,
    cover = false,
  ) =>
    siteFrom(FULL, (site) => {
      for (const asset of site.media ?? []) {
        if (asset.kind === "video") change(asset);
      }
      if (cover) {
        const hero = site.pages[0].sections[0];
        if (hero.type === "hero") {
          hero.layout = "cover";
          hero.media_id = "van-tour";
        }
      }
    });

  it("refuses a background video over 4 MB, naming it", async () => {
    await fileOf("big/background.mp4", BUDGETS.backgroundVideo + 1);
    const build = buildSite(
      preview({
        validate: withVideo((asset) => {
          asset.storage_key = "big/background.mp4";
        }, true),
      }),
    );

    await expect(build).rejects.toThrow(
      'Media "van-tour": "big/background.mp4" is 4.0 MB; a background video may be at most 4.0 MB.',
    );
  });

  it("lets a section video be up to 8 MB, and refuses one over", async () => {
    await fileOf("big/section-ok.mp4", BUDGETS.backgroundVideo + 1);
    await fileOf("big/section.mp4", BUDGETS.sectionVideo + 1);

    await expect(
      buildSite(
        preview({
          validate: withVideo((asset) => {
            asset.storage_key = "big/section-ok.mp4";
          }),
        }),
      ),
    ).resolves.toBeDefined();
    await expect(
      buildSite(
        preview({
          validate: withVideo((asset) => {
            asset.storage_key = "big/section.mp4";
          }),
        }),
      ),
    ).rejects.toThrow(
      /Media "van-tour": "big\/section.mp4" is 8.0 MB; a section or gallery video may be at most 8.0 MB/,
    );
  });

  it("refuses an image whose written file is over 300 KB at any width", async () => {
    const path = join(media, "big/noise.png");
    await mkdir(dirname(path), { recursive: true });
    const noise = Buffer.alloc(1600 * 1067 * 3);
    for (let index = 0; index < noise.length; index += 1) {
      noise[index] = (index * 2654435761) >>> 24;
    }
    await sharp(noise, { raw: { width: 1600, height: 1067, channels: 3 } })
      .png()
      .toFile(path);

    await expect(
      buildSite(
        preview({
          validate: siteFrom(FULL, (site) => {
            for (const asset of site.media ?? []) {
              if (asset.id === "van-photo") asset.storage_key = "big/noise.png";
            }
          }),
        }),
      ),
    ).rejects.toThrow(
      /Media "van-photo": the \d+px image written from "big\/noise.png" is \d+ KB; an image may be at most 300 KB at each width/,
    );
  });

  it("refuses captions that are not WebVTT, or over 100 KB", async () => {
    await fileOf("big/not.vtt", 200, "1\n00:00:00,000 --> 00:00:01,000\nSRT\n");
    await fileOf("big/huge.vtt", BUDGETS.captions + 1, "WEBVTT\n");

    await expect(
      buildSite(
        preview({
          validate: withVideo((asset) => {
            asset.captions = {
              storage_key: "big/not.vtt",
              language: "en",
              label: "English",
            };
          }),
        }),
      ),
    ).rejects.toThrow(
      /"big\/not.vtt" is not WebVTT: it must begin with "WEBVTT"/,
    );
    await expect(
      buildSite(
        preview({
          validate: withVideo((asset) => {
            asset.captions = {
              storage_key: "big/huge.vtt",
              language: "en",
              label: "English",
            };
          }),
        }),
      ),
    ).rejects.toThrow(
      /"big\/huge.vtt" is 101 KB; a captions file may be at most 100 KB/,
    );
  });

  it("copies the captions and gives every player of the video its track", async () => {
    const { outDir } = await buildSite(preview());
    for (const page of ["index.html", "contact/index.html"]) {
      for (const track of parse(join(outDir, page)).querySelectorAll(
        "video track",
      )) {
        const src = track.getAttribute("src") ?? "";
        expect(src).toMatch(/^\/media\/van-tour-captions-[0-9a-f]{8}\.vtt$/);
        expect(await readFile(join(outDir, src), "utf8")).toMatch(/^WEBVTT/);
        expect(track.getAttribute("srclang")).toBe("en");
      }
    }
  });
});

describe("media files", () => {
  /** The full sample with the hero image's storage key changed. */
  const withKey = (key: string) =>
    siteFrom(FULL, (site) => {
      const asset = site.media?.find(({ id }) => id === "van-photo");
      if (asset) asset.storage_key = key;
    });

  beforeAll(async () => {
    // A file and a folder outside the media folder, and links to them inside.
    await flatImage(join(work, "outside/secret.jpg"), 1600, 1067, "#000000");
    await symlink(join(work, "outside/secret.jpg"), join(media, "linked.jpg"));
    await symlink(join(work, "outside"), join(media, "linked-folder"));
  });

  it.each([
    ["..", "../outside/secret.jpg", /climbs out of the folder with "\.\."/],
    ["an absolute path", "/etc/hosts", /is an absolute path/],
    [
      "a symlink to a file",
      "linked.jpg",
      /leads outside the folder through a link/,
    ],
    [
      "a symlink to a folder",
      "linked-folder/secret.jpg",
      /leads outside the folder through a link/,
    ],
  ])(
    "refuses a storage key that escapes through %s",
    async (_label, key, message) => {
      const outDir = freshOut();
      const build = buildSite(preview({ outDir, validate: withKey(key) }));

      await expect(build).rejects.toThrow(BuildError);
      await expect(build).rejects.toThrow(message);
      await expect(build).rejects.toThrow(/Media "van-photo"/);
      await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
      expect(await leftovers()).toEqual([]);
    },
  );

  it("refuses an absolute path that the test media folder itself holds", async () => {
    const key = join(media, "examples/fictional-falls/van.jpg");

    await expect(
      buildSite(preview({ validate: withKey(key) })),
    ).rejects.toThrow(/is an absolute path/);
  });

  it("names the media id of a missing file", async () => {
    const outDir = freshOut();
    const build = buildSite(
      preview({
        outDir,
        validate: withKey("examples/fictional-falls/gone.jpg"),
      }),
    );

    await expect(build).rejects.toThrow(
      new BuildError(
        'Media "van-photo": no file at "examples/fictional-falls/gone.jpg" in the media folder.',
        { code: "media.missing", media: "van-photo" },
      ),
    );
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
    expect(await leftovers()).toEqual([]);
  });

  it("refuses a file whose shape is not the site file's", async () => {
    await expect(
      buildSite(
        preview({ validate: withKey("examples/fictional-falls/team.jpg") }),
      ),
    ).rejects.toThrow(
      /Media "van-photo": the file is 1200×1200, but the site file says 1600×1067/,
    );
  });

  it("refuses a file that is not an image", async () => {
    await expect(
      buildSite(
        preview({ validate: withKey("examples/fictional-falls/van-tour.mp4") }),
      ),
    ).rejects.toThrow(
      /Media "van-photo": .* is not an image this build can read/,
    );
  });

  it("never writes media no visible section uses", async () => {
    const validate = siteFrom(FULL, (site) => {
      for (const page of site.pages) {
        for (const section of page.sections) {
          if (section.type === "gallery" || section.type === "video") {
            section.hidden = true;
          }
        }
      }
    });

    const { files } = await buildSite(preview({ validate }));

    expect(files.some((file) => file.includes("van-tour"))).toBe(false);
    expect(files.some((file) => file.includes("van-photo"))).toBe(true);
  });

  it("never widens a small image, and gives one file no srcset", async () => {
    await flatImage(join(media, "small.jpg"), 300, 200, "#336699");
    const validate = siteFrom(FULL, (site) => {
      const asset = site.media?.find(({ id }) => id === "van-photo");
      if (asset) {
        Object.assign(asset, {
          storage_key: "small.jpg",
          width: 300,
          height: 200,
        });
      }
    });

    const { outDir, files } = await buildSite(preview({ validate }));
    const hero = parse(join(outDir, "index.html")).querySelector("#hero img");

    expect(
      files.filter((file) => file.startsWith("media/van-photo-")),
    ).toHaveLength(1);
    expect(hero?.getAttribute("width")).toBe("300");
    expect(hero?.getAttribute("height")).toBe("200");
    expect(hero?.hasAttribute("srcset")).toBe(false);
    expect(hero?.hasAttribute("sizes")).toBe(false);
  });
});

describe("missing media", () => {
  /** A media folder that holds nothing: every file the pages use is missing. */
  let empty: string;

  beforeAll(async () => {
    empty = join(media, "nothing");
    await mkdir(empty, { recursive: true });
  });

  it("names every missing file, not only the first, with a code each", async () => {
    const outDir = freshOut();

    const error = await buildSite(preview({ outDir, mediaDir: empty })).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(BuildError);
    const reasons = (error as BuildError).reasons;
    expect(reasons.map((reason) => reason.code)).toEqual(
      reasons.map(() => "media.missing"),
    );
    expect(reasons.map((reason) => reason.media)).toEqual(
      expect.arrayContaining(["van-photo", "van-tour"]),
    );
    expect(
      reasons.some((reason) => reason.message.includes("van-tour.en.vtt")),
    ).toBe(true);
    expect((error as BuildError).message.split("\n")).toHaveLength(
      reasons.length,
    );
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
    expect(await leftovers()).toEqual([]);
  });

  it("names missing captions when the video itself is there", async () => {
    const build = buildSite(
      preview({
        validate: withCaptionsKey("examples/fictional-falls/gone.vtt"),
      }),
    );

    await expect(build).rejects.toThrow(
      new BuildError(
        'Media "van-tour": no file at "examples/fictional-falls/gone.vtt" in the media folder.',
        { code: "media.missing", media: "van-tour" },
      ),
    );
  });

  it("gives a code to a media file that is not what the site file says", async () => {
    const error = await buildSite(
      preview({
        validate: siteFrom(FULL, (site) => {
          const asset = site.media?.find(({ id }) => id === "van-photo");
          if (asset?.kind === "image") asset.height = 400;
        }),
      }),
    ).catch((caught: unknown) => caught);

    expect((error as BuildError).reasons).toEqual([
      expect.objectContaining({ code: "media.invalid", media: "van-photo" }),
    ]);
  });

  describe("with stand-ins, in a preview build", () => {
    let outDir: string;
    let standIns: readonly { media: string; storageKey: string }[];

    beforeAll(async () => {
      ({ outDir, standIns } = await buildSite(
        preview({ mediaDir: empty, standIns: true }),
      ));
    });

    it("lists each media file it stood in for, captions included", () => {
      expect(standIns).toContainEqual({
        media: "van-photo",
        storageKey: "examples/fictional-falls/van.jpg",
      });
      expect(standIns).toContainEqual({
        media: "van-tour",
        storageKey: "examples/fictional-falls/van-tour.en.vtt",
      });
      expect(standIns).toContainEqual({
        media: "van-tour",
        storageKey: "examples/fictional-falls/van-tour.mp4",
      });
    });

    it("draws each image as a flat grey picture of the site file's shape", async () => {
      const images = parse(join(outDir, "index.html")).querySelectorAll("img");
      expect(images.length).toBeGreaterThan(0);
      for (const image of images) {
        const src = image.getAttribute("src") ?? "";
        const { width, height } = await sharp(join(outDir, src)).metadata();
        const declared =
          Number(image.getAttribute("width")) /
          Number(image.getAttribute("height"));
        expect(Math.abs(width / height - declared) / declared).toBeLessThan(
          0.01,
        );
      }
    });

    it("draws a missing video as the stand-in clip, keeps its poster and leaves out its captions", async () => {
      const video = parse(join(outDir, "index.html")).querySelector("video");
      const src =
        video?.querySelector("source")?.getAttribute("src") ??
        video?.getAttribute("src") ??
        "";

      expect(src).toMatch(/^\/media\/van-tour-[0-9a-f]{8}\.mp4$/);
      expect(await readFile(join(outDir, src))).toEqual(
        await readFile(STAND_IN_VIDEO),
      );
      expect(video?.getAttribute("poster")).toMatch(/^\/media\/van-photo-/);
      expect(video?.querySelector("track")).toBeNull();
    });

    it("is byte-identical when built again", async () => {
      const again = await buildSite(
        preview({ mediaDir: empty, standIns: true }),
      );

      expect(again.files).toEqual(await listFiles(outDir));
      for (const file of again.files) {
        expect(await readFile(join(again.outDir, file))).toEqual(
          await readFile(join(outDir, file)),
        );
      }
    });

    it("draws nothing when every file is there", async () => {
      const { standIns: none } = await buildSite(preview({ standIns: true }));

      expect(none).toEqual([]);
    });
  });

  it("refuses stand-ins in a publish build, before anything else", async () => {
    const build = buildSite({
      ...preview({ mediaDir: empty, standIns: true }),
      mode: "publish",
      baseUrl: BASE_URL,
    });

    await expect(build).rejects.toThrow(
      new BuildError(
        "Stand-ins are for preview builds only: a published site never shows one.",
        { code: "arguments" },
      ),
    );
  });
});

describe("the output folder", () => {
  it("is refused when it is not empty, and left as it was", async () => {
    const outDir = freshOut();
    await mkdir(outDir);
    await writeFile(join(outDir, "keep.txt"), "mine");

    await expect(buildSite(preview({ outDir }))).rejects.toThrow(
      /is not empty\. Choose another folder, or pass --clean/,
    );
    expect(await listFiles(outDir)).toEqual(["keep.txt"]);
  });

  it("is replaced whole with --clean", async () => {
    const outDir = freshOut();
    await mkdir(outDir);
    await writeFile(join(outDir, "stale.html"), "old");

    const { files } = await buildSite(preview({ outDir, clean: true }));

    expect(await listFiles(outDir)).toEqual(files);
    expect(await leftovers()).toEqual([]);
  });

  it("is kept when a --clean build fails", async () => {
    const outDir = freshOut();
    await mkdir(outDir);
    await writeFile(join(outDir, "keep.txt"), "mine");

    await expect(
      buildSite(
        preview({ outDir, clean: true, mode: "publish", baseUrl: BASE_URL }),
      ),
    ).rejects.toThrow(/Cannot publish/);
    expect(await listFiles(outDir)).toEqual(["keep.txt"]);
    expect(await leftovers()).toEqual([]);
  });

  it("may exist already if it is empty", async () => {
    const outDir = freshOut();
    await mkdir(outDir);

    const { files } = await buildSite(preview({ outDir }));

    expect(await listFiles(outDir)).toEqual(files);
  });
});

describe("validation by the Python parser", () => {
  it("accepts the full sample and renders what the parser returns", async () => {
    const site = await validateWithPython(FULL);

    expect(site.pages.map((page) => page.slug)).toEqual(["", "contact"]);
    const { files } = await buildSite(
      preview({ validate: validateWithPython }),
    );
    expect(files).toContain("contact/index.html");
  });

  it("refuses an invalid site file before anything is rendered", async () => {
    const outDir = freshOut();
    const build = buildSite({
      sitePath: join(EXAMPLES, "invalid/booking-without-url.json"),
      // A media folder that does not exist: the build never gets that far.
      mediaDir: join(work, "no-such-folder"),
      outDir,
      mode: "preview",
    });

    await expect(build).rejects.toThrow(BuildError);
    await expect(build).rejects.toThrow(/^The site file is invalid:\n- /);
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
    expect(await leftovers()).toEqual([]);
  });

  it("refuses a storage key with .. in Python too, before the builder's own check", async () => {
    const path = join(work, "dotdot.json");
    const site = await readAsIs(MINIMAL);
    site.media = [
      {
        id: "escape",
        kind: "image",
        storage_key: "../outside/secret.jpg",
        alt: "An invented image",
        width: 10,
        height: 10,
      },
    ];
    await writeFile(path, JSON.stringify(site));

    await expect(validateWithPython(path)).rejects.toThrow(
      /^The site file is invalid:\n- media\[0\]/,
    );
    await rm(path);
  });

  it("refuses a site file that is not there", async () => {
    await expect(validateWithPython(join(work, "absent.json"))).rejects.toThrow(
      /Cannot read the site file/,
    );
  });
});

describe("a version 1 site file", () => {
  // Written before business.kind and business.serves existed: no address
  // and no service areas, so the migration gives it one placeholder area.
  const V1_MINIMAL = join(
    root,
    "packages/taban-domain/tests/data/v1/sample-minimal.json",
  );

  it("is migrated by Python and builds in preview, showing the placeholder area", async () => {
    const { outDir } = await buildSite({
      sitePath: V1_MINIMAL,
      mediaDir: media,
      outDir: freshOut(),
      mode: "preview",
      year: 2026,
      validate: validateWithPython,
    });
    const footer = parse(join(outDir, "index.html")).querySelector("footer");

    expect(footer?.querySelector("[data-placeholder]")?.textContent).toContain(
      "Owner to confirm the places the business serves",
    );
  });

  it("is refused in publish, naming the placeholder area", async () => {
    const outDir = freshOut();

    await expect(
      buildSite({
        sitePath: V1_MINIMAL,
        mediaDir: media,
        outDir,
        baseUrl: BASE_URL,
        year: 2026,
        validate: validateWithPython,
      }),
    ).rejects.toThrow(
      /Cannot publish: business\.service_areas\[0\] is a placeholder \(Owner to confirm the places the business serves\)/,
    );
    await expect(readdir(outDir)).rejects.toThrow(/ENOENT/);
  });
});
