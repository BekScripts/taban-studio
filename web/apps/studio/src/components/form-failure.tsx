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

/**
 * In place of a form that couldn't be drawn again with what was typed: it
 * says so, rather than show the last saved values as if they were typed.
 */
export function NotKept({
  failure,
  saved,
  again,
  ref,
}: {
  readonly failure?: ShownFailure | undefined;
  /** The version the save made, if it did: only its form is missing then. */
  readonly saved?: number | undefined;
  /** This page's address, from the page itself. */
  readonly again: string | undefined;
  readonly ref?: Ref<HTMLDivElement> | undefined;
}) {
  const { title, body, reference } =
    failure === undefined ? {} : describeFailure(failure);
  return (
    <div ref={ref} role="alert" tabIndex={-1} autoFocus>
      {saved === undefined ? (
        <p>
          {title === undefined ? null : (
            <>
              <strong>{title}.</strong> {body}{" "}
            </>
          )}
          Nothing was saved, and what you typed couldn&apos;t be kept.
        </p>
      ) : (
        <p>{`Saved as version ${String(saved)}, but this form couldn't be shown again.`}</p>
      )}
      {reference === undefined ? null : (
        <p>
          Reference: <code>{reference}</code>
        </p>
      )}
      {again === undefined ? null : (
        <p>
          <a href={again}>Open this form again</a>
        </p>
      )}
    </div>
  );
}
