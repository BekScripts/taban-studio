/**
 * The hidden field a site form carries its opened version in (`opened.ts`),
 * and where a post has it. Free of the schema, as the form uses it too.
 *
 * A version is in a post once:
 *
 * - in this field, as the page drew it. With JavaScript on the form keeps it
 *   from then on, under the name `HELD_NAME`, and no answer repeats it;
 * - or, with JavaScript off, in the state of a failed save's answer: the page
 *   that draws that answer may have no version of its own. The form then
 *   draws no field.
 */
/** The field's name until the page's script runs. */
export const OPENED_NAME = "opened_version";
/** Its name once it has: the form holds the version, whatever the answer. */
export const HELD_NAME = "held_version";

/** How a carried version starts: whose it is. */
export function openedFor(
  siteId: string,
  version: string,
  part: string,
): string {
  const whose = JSON.stringify({ site: siteId, version, part });
  return `${whose.slice(0, -1)},"file":`;
}

/** What a post carries: untrusted text, if any, and whether the form keeps it. */
export function postedVersion(
  previous: unknown,
  form: FormData,
): { readonly text: unknown; readonly held: boolean } {
  const held = form.get(HELD_NAME);
  const state: unknown =
    typeof previous === "object" &&
    previous !== null &&
    Object.hasOwn(previous, "opened")
      ? (previous as { readonly opened?: unknown }).opened
      : undefined;
  if (held !== null) return { text: held === "" ? state : held, held: true };
  return { text: form.get(OPENED_NAME) ?? state, held: false };
}
