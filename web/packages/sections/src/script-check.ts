/**
 * Which scripts a page may carry, for tests: this package's and the
 * builder's. A declared entry of its own (`@taban/sections/script-check`),
 * apart from the main one, and pure: it reads a parsed page and loads nothing
 * that renders.
 */
import { HERO_VIDEO_SCRIPT } from "./hero-video-script.ts";

/** The scripts a page is expected to carry. */
export interface ExpectedScripts {
  /** The hero video script (ADR 0015), on a page with a background video. */
  readonly heroVideo: boolean;
  /** The structured data's one data block, when the caller asked for it. */
  readonly structuredData: boolean;
}

function isHeroVideoScript(script: Element): boolean {
  return (
    script.getAttributeNames().join(" ") === "data-hero-video" &&
    script.textContent === HERO_VIDEO_SCRIPT
  );
}

/**
 * The structured data's block: in the head, with exactly its type and
 * marker and nothing else (no `src`), and text that parses as JSON. Any
 * other `type`, even one a browser would not run, is not it.
 */
function isStructuredData(script: Element): boolean {
  if (
    script.parentElement?.tagName !== "HEAD" ||
    script.getAttributeNames().sort().join(" ") !==
      "data-structured-data type" ||
    script.getAttribute("type") !== "application/ld+json"
  ) {
    return false;
  }
  try {
    JSON.parse(script.textContent);
    return true;
  } catch {
    return false;
  }
}

/**
 * Every way a page's scripts differ from the ones expected: the hero video
 * script where the page has a background video, and the structured data's
 * block where asked for, each exactly once. Any other script is a problem,
 * whatever its type. Empty when all is well.
 */
export function scriptProblems(
  doc: Document,
  expected: ExpectedScripts,
): string[] {
  const problems: string[] = [];
  let heroVideo = 0;
  let structuredData = 0;
  for (const script of doc.querySelectorAll("script")) {
    if (expected.heroVideo && heroVideo === 0 && isHeroVideoScript(script)) {
      heroVideo += 1;
    } else if (
      expected.structuredData &&
      structuredData === 0 &&
      isStructuredData(script)
    ) {
      structuredData += 1;
    } else {
      problems.push(`unexpected: ${script.outerHTML.slice(0, 120)}`);
    }
  }
  if (expected.heroVideo && heroVideo === 0) {
    problems.push("missing: the hero video script");
  }
  if (expected.structuredData && structuredData === 0) {
    problems.push("missing: the structured data");
  }
  return problems;
}
