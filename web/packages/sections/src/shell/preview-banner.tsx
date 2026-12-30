import type { ReactNode } from "react";

/** The banner's words, exactly. Nothing from the site file is added. */
const PREVIEW_BANNER_TEXT = "Preview by Taban Digital";

/**
 * The strip a preview link's pages open with: first in the body, in normal
 * flow above the header, so it never covers the header, the sticky header or
 * the action bar. A landmark of its own, since axe wants all content in one;
 * its name differs from its text, so a screen reader reads the text once.
 * No live region and nothing focusable: the skip link stays the first stop.
 * `on_primary` on `primary` is a contrast pair every theme and every accepted
 * colour override passes.
 */
export function PreviewBanner(): ReactNode {
  return (
    <aside
      aria-label="Preview notice"
      data-preview-banner=""
      className="bg-primary text-on-primary"
    >
      <p className="mx-auto max-w-content px-4 py-2 text-center text-small">
        {PREVIEW_BANNER_TEXT}
      </p>
    </aside>
  );
}
