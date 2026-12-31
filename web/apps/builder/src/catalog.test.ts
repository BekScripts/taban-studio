// @vitest-environment jsdom
/**
 * `make catalog`, end to end: the three fixtures through the real Python
 * validation and the real media pipeline, into a folder.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildCatalog } from "./catalog.ts";
import { main } from "./catalog-cli.ts";
import { domScan } from "./dom-links.ts";
import { BuildError } from "./errors.ts";
import { scanPage } from "./links.ts";

// These tests build whole sites: Python validation, image encoding and
// dozens of pages. On a loaded or two-core machine one build can pass
// Vitest's default five seconds, so they get room.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FIXTURES = join(root, "fixtures/sites");

let work: string;
let out: string;
let files: readonly string[];

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-catalog-"));
  ({ outDir: out, files } = await buildCatalog({
    fixturesDir: FIXTURES,
    outDir: join(work, "catalog"),
    year: 2026,
  }));
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe("the built catalog", () => {
  it("holds the index, a page per section type, the full pages and robots.txt", async () => {
    expect(files).toContain("index.html");
    expect(
      files.filter((file) => /^sections\/[a-z-]+\/index\.html$/.test(file)),
    ).toHaveLength(16);
    // Each of the six fixtures' home pages in each of the six themes, in its
    // own theme with subtle and with lively motion, and in three palettes.
    expect(files.filter((file) => file.startsWith("pages/"))).toHaveLength(66);
    expect(await readFile(join(out, "robots.txt"), "utf8")).toBe(
      "User-agent: *\nDisallow: /\n",
    );
  });

  it("has every address and id the link check reads, as a full HTML parser reads them", async () => {
    const pages = files.filter((name) => name.endsWith(".html"));
    for (const file of pages) {
      const html = await readFile(join(out, file), "utf8");
      const ours = scanPage(html);
      const parser = domScan(html);

      expect(ours.addresses, file).toEqual(parser.addresses);
      expect([...ours.ids].sort(), file).toEqual([...parser.ids].sort());
    }
    expect(pages.length).toBeGreaterThan(80);
  });

  it("holds every media file its pages name", async () => {
    let followed = 0;
    for (const file of files.filter((name) => name.endsWith(".html"))) {
      const doc = new DOMParser().parseFromString(
        await readFile(join(out, file), "utf8"),
        "text/html",
      );
      const addresses: string[] = [];
      for (const element of doc.querySelectorAll("img, video")) {
        for (const name of ["src", "poster"]) {
          const value = element.getAttribute(name);
          if (value !== null) addresses.push(value);
        }
        for (const source of (element.getAttribute("srcset") ?? "")
          .split(", ")
          .filter(Boolean)) {
          addresses.push(source.split(" ")[0] ?? "");
        }
      }
      for (const address of addresses) {
        expect(address, file).toMatch(/^\/media\//);
        expect(files, `${file}: ${address}`).toContain(address.slice(1));
        followed += 1;
      }
    }
    expect(followed).toBeGreaterThan(100);
  });

  it("is byte-identical when built again", async () => {
    const again = await buildCatalog({
      fixturesDir: FIXTURES,
      outDir: join(work, "again"),
      year: 2026,
    });

    expect(again.files).toEqual(files);
    for (const file of files) {
      const [first, second] = await Promise.all([
        readFile(join(out, file)),
        readFile(join(again.outDir, file)),
      ]);
      expect(first.equals(second), file).toBe(true);
    }
  });

  it("replaces what was in the output folder", async () => {
    const outDir = join(work, "replaced");
    await mkdir(outDir);
    await writeFile(join(outDir, "stale.html"), "old");

    const result = await buildCatalog({
      fixturesDir: FIXTURES,
      outDir,
      year: 2026,
    });

    expect(result.files).not.toContain("stale.html");
    await expect(readFile(join(outDir, "stale.html"))).rejects.toThrow(
      /ENOENT/,
    );
  });
});

describe("a catalog that cannot be built", () => {
  it("says so when the fixtures folder is missing or empty", async () => {
    const empty = join(work, "empty");
    await mkdir(empty);

    await expect(
      buildCatalog({
        fixturesDir: join(work, "absent"),
        outDir: join(work, "x"),
      }),
    ).rejects.toThrow(BuildError);
    await expect(
      buildCatalog({ fixturesDir: empty, outDir: join(work, "x") }),
    ).rejects.toThrow(/No fixture sites/);
  });

  it("explains the command line when an option is missing", async () => {
    const lines: string[] = [];
    const original = console.error;
    console.error = (line: string) => lines.push(line);
    try {
      expect(await main(["--out", "somewhere"])).toBe(2);
    } finally {
      console.error = original;
    }

    expect(lines[0]).toContain("--fixtures and --out are both needed");
  });
});
