// @vitest-environment jsdom
/**
 * The rule for which scripts a page may carry, on small hand-made pages.
 * Through the package's declared entry, as the builder's tests import it.
 */
import { scriptProblems } from "@taban/sections/script-check";
import { describe, expect, it } from "vitest";

import { HERO_VIDEO_SCRIPT } from "./hero-video-script.ts";

const DATA =
  '<script type="application/ld+json" data-structured-data="">{"@type":"LocalBusiness"}</script>';
const HERO = `<script data-hero-video="">${HERO_VIDEO_SCRIPT}</script>`;

function page(head: string, body = ""): Document {
  return new DOMParser().parseFromString(
    `<!doctype html><html><head><title>T</title>${head}</head><body><main>${body}</main></body></html>`,
    "text/html",
  );
}

const BOTH = { heroVideo: true, structuredData: true };
const DATA_ONLY = { heroVideo: false, structuredData: true };
const NONE = { heroVideo: false, structuredData: false };

describe("the scripts a page may carry", () => {
  it("are the one data block, and the hero video script beside a background video", () => {
    expect(scriptProblems(page(DATA), DATA_ONLY)).toEqual([]);
    expect(scriptProblems(page(DATA, HERO), BOTH)).toEqual([]);
    expect(scriptProblems(page(""), NONE)).toEqual([]);
  });

  it("must be there when expected", () => {
    expect(scriptProblems(page(""), BOTH)).toEqual([
      "missing: the hero video script",
      "missing: the structured data",
    ]);
  });

  it.each([
    ["a second data block", page(DATA + DATA)],
    ["a second hero video script", page(DATA, HERO + HERO)],
    ["a plain script", page(DATA, "<script>alert(1)</script>")],
    ["an empty script", page(DATA, "<script></script>")],
    ["a script from an address", page(DATA, '<script src="/a.js"></script>')],
    ["a module", page(DATA, '<script type="module">import "/a.js"</script>')],
    ["an import map", page(`${DATA}<script type="importmap">{}</script>`)],
    ["another data type", page(DATA, '<script type="text/plain">a</script>')],
    [
      "an unmarked JSON-LD block",
      page(`${DATA}<script type="application/ld+json">{}</script>`),
    ],
    ["a script inside an svg", page(DATA, "<svg><script>1</script></svg>")],
  ])("are never joined by %s", (_name, doc) => {
    const heroVideo = doc.querySelector("script[data-hero-video]") !== null;

    expect(scriptProblems(doc, { heroVideo, structuredData: true })).toEqual([
      expect.stringMatching(/^unexpected: <script/),
    ]);
  });

  it.each([
    ["in the body", page("", DATA)],
    ["with an address", page(DATA.replace("<script", '<script src="/a.js"'))],
    ["with one more attribute", page(DATA.replace("<script", "<script async"))],
    ["without its marker", page(DATA.replace(' data-structured-data=""', ""))],
    ["of another type", page(DATA.replace("ld+json", "json"))],
    ["of a type in capitals", page(DATA.replace("ld+json", "LD+JSON"))],
    ["that is not JSON", page(DATA.replace("{", "{,"))],
    ["that is empty", page(DATA.replace(/\{.*\}/, ""))],
  ])("don't count a data block %s", (_name, doc) => {
    expect(scriptProblems(doc, DATA_ONLY)).toEqual([
      expect.stringMatching(/^unexpected: <script/),
      "missing: the structured data",
    ]);
  });

  it("hold no data block or hero video script where none is expected", () => {
    expect(scriptProblems(page(DATA, HERO), NONE)).toHaveLength(2);
  });
});
