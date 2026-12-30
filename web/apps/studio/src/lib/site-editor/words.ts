/**
 * The words a field is shown with, made from the schema's names: the schema
 * carries no titles for fields, so `background_image_id` reads as
 * "Background image" and `CtaBandSection` as "Call to action band section".
 */

/** Short words in the schema's names, written out for the team. */
const WORDS: ReadonlyMap<string, string> = new Map([
  ["url", "link"],
  ["seo", "search listing"],
  ["cta", "call to action"],
  ["faq", "FAQ"],
  ["nav", "navigation"],
  ["alt", "alt text"],
]);

/** A name in words, with the first letter in capitals. */
function sentence(words: readonly string[]): string {
  const text = words
    .filter((word) => word !== "")
    .map((word) => WORDS.get(word.toLowerCase()) ?? word.toLowerCase())
    .join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A property's name in words. A media reference loses its `_id`:
 * `photo_id` is "Photo", `media_ids` is "Media".
 */
export function labelForKey(key: string): string {
  return sentence(key.replace(/_ids?$/, "").split("_"));
}

/** A model's name in words: `TeamMember` is "Team member". */
export function labelForTitle(title: string): string {
  return sentence(title.split(/(?=[A-Z])/));
}

/** A fixed value in words: `home_services` is "Home services". */
export function labelForValue(value: string | number): string {
  return typeof value === "number" ? String(value) : sentence(value.split("_"));
}

/** One of a list's items: `items` is "Item", `members` is "Member". */
export function singular(label: string): string {
  if (label.endsWith("ies")) return `${label.slice(0, -3)}y`;
  if (label.endsWith("s") && !label.endsWith("ss")) return label.slice(0, -1);
  return label;
}

/** "a" or "an", for "Add a review", "Add an item". */
export function article(word: string): string {
  return /^[aeiou]/i.test(word) || word.startsWith("FAQ") ? "an" : "a";
}
