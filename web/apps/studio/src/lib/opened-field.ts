/**
 * The hidden field a site form carries its opened version in (`opened.ts`).
 * It is the only place a post has one. Free of the schema, as the form uses
 * it too.
 */
/** The field's name. */
export const OPENED_NAME = "opened_version";

/** How a carried version starts: whose it is. */
export function openedFor(
  siteId: string,
  version: string,
  part: string,
): string {
  const whose = JSON.stringify({ site: siteId, version, part });
  return `${whose.slice(0, -1)},"file":`;
}
