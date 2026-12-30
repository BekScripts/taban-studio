/**
 * A failure that isn't about one field, shown at the top of a form that keeps
 * what was typed: the API unreachable, an internal error and its reference.
 */
import type { Ref } from "react";

import type { ShownFailure } from "../lib/respond.ts";

import { describeFailure } from "./problem.tsx";

export function FormFailure({
  failure,
  ref,
}: {
  readonly failure: ShownFailure;
  /** The element a form moves the focus to. */
  readonly ref?: Ref<HTMLDivElement> | undefined;
}) {
  const { title, body, reference } = describeFailure(failure);
  return (
    <div ref={ref} role="alert" tabIndex={-1} autoFocus>
      <p>
        <strong>{title}.</strong> {body} Nothing was saved; what you typed is
        still below.
      </p>
      {reference === undefined ? null : (
        <p>
          Reference: <code>{reference}</code>
        </p>
      )}
    </div>
  );
}
