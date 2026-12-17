import type { ReactNode } from "react";

import { Fill } from "../fill.tsx";
import type { Fillable } from "../placeholders.ts";

/** The text split at each blank line. */
function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/**
 * Longer site file text, where a blank line starts a new paragraph: the
 * about body and a FAQ answer. A placeholder shows as its badge in preview
 * and stops a publish.
 */
export function Paragraphs({
  value,
}: {
  readonly value: Fillable<string>;
}): ReactNode {
  return (
    <Fill value={value}>
      {(text) =>
        paragraphs(text).map((paragraph, index) => (
          // The paragraphs are fixed for a render.
          <p key={index} className="max-w-text">
            {paragraph}
          </p>
        ))
      }
    </Fill>
  );
}
