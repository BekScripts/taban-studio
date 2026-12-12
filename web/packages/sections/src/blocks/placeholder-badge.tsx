import type { ReactNode } from "react";

/**
 * A preview-only marker for a missing fact: "Needs: <note>". Drawn as an
 * accent fill under `on_accent`, the one checked pair for accent.
 */
export function PlaceholderBadge({
  note,
}: {
  readonly note: string;
}): ReactNode {
  return (
    <span
      data-placeholder=""
      className="inline-block rounded-small bg-accent px-2 text-small text-on-accent"
    >
      <strong>Needs:</strong> {note}
    </span>
  );
}
