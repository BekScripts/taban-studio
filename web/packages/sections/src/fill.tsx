import type { ReactNode } from "react";

import { useRenderState } from "./context.tsx";
import { PlaceholderBadge } from "./blocks/placeholder-badge.tsx";
import {
  isPlaceholder,
  UnpublishablePlaceholderError,
} from "./placeholders.ts";
import type { Fillable } from "./placeholders.ts";

export interface FillProps<T> {
  /** A site file value that may be a placeholder. */
  readonly value: Fillable<T>;
  /** Renders the real value. Not called for a placeholder. */
  readonly children: (value: T) => ReactNode;
}

/**
 * Renders a value that may be a placeholder. A real value goes to `children`;
 * a placeholder becomes a "Needs: …" badge in preview, and in publish throws
 * `UnpublishablePlaceholderError` naming its location in the site file.
 *
 * Use it wherever a fillable value ends up in an attribute, such as a `tel:`
 * link; `Text` and `Heading` use it for text.
 */
export function Fill<T>({ value, children }: FillProps<T>): ReactNode {
  const state = useRenderState();
  if (!isPlaceholder(value)) {
    return children(value);
  }
  if (state.context.mode === "publish") {
    throw new UnpublishablePlaceholderError(
      state.placeholders.get(value) ?? "an unknown location",
      value.note,
    );
  }
  return <PlaceholderBadge note={value.note} />;
}
