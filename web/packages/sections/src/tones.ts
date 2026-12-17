/**
 * Section rhythm: which of the two page tones each section is drawn on.
 *
 * Sections alternate between the background and the surface tone by their
 * position on the page, so two neighbours never share one. A section never
 * chooses its tone, just as it never chooses its heading level. A call to
 * action band keeps its own treatment and is left out of the count.
 */
import type { Page } from "@solise/site-types";

/** One of the two colours a section can sit on. */
export type Tone = "background" | "surface";

/** The other tone: what a card uses, so it reads as a card on its section. */
export function otherTone(tone: Tone): Tone {
  return tone === "background" ? "surface" : "background";
}

/**
 * Each visible section's tone, by section id. The first is on the
 * background, so a page (and its hero) always opens on it; each later
 * section takes the other tone from the one before. A `cta_band` is given
 * the background and does not move the alternation on.
 */
export function sectionTones(page: Page): Map<string, Tone> {
  const tones = new Map<string, Tone>();
  let next: Tone = "background";
  for (const section of page.sections) {
    if (section.hidden === true) continue;
    if (section.type === "cta_band") {
      tones.set(section.id, "background");
      continue;
    }
    tones.set(section.id, next);
    next = otherTone(next);
  }
  return tones;
}
