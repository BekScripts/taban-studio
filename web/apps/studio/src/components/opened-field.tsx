/**
 * The hidden field with the version a site form was opened from, for drawing
 * the form again when the API is down: see `lib/opened-field.ts`.
 *
 * It is measured each time the form is drawn, with the answer then shown, and
 * left out if the post could get too big (`lib/post-size.ts`).
 */
import { useState, useSyncExternalStore } from "react";

import { HELD_NAME, OPENED_NAME, openedFor } from "../lib/opened-field.ts";
import type { PartState } from "../lib/post-size.ts";
import { fits, postBytes, stateBytes } from "../lib/post-size.ts";

const never = () => () => undefined;

export function OpenedField({
  siteId,
  state,
  opened,
}: {
  readonly siteId: string;
  readonly state: PartState;
  /** The version the page was drawn from, if it could load one. */
  readonly opened: string | undefined;
}) {
  // False on the server and until the page's script runs.
  const scripts = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const [first] = useState(() => stateBytes(state));
  const [held, setHeld] = useState(state.opened ?? opened);
  const whose = openedFor(siteId, state.base, state.part);
  // The page may move on to a newer version while the form stays on its own.
  if (opened !== held && opened?.startsWith(whose) === true) setHeld(opened);

  // Its state has it: see `lib/opened-field.ts`.
  if (!scripts && state.opened !== undefined) return null;
  const name = scripts ? HELD_NAME : OPENED_NAME;
  const field =
    held?.startsWith(whose) === true ? { name, value: held } : undefined;
  if (field !== undefined && fits(postBytes(state, first, field)))
    return <input type="hidden" {...field} />;
  // Nothing more to carry, but the answer must not repeat the state's.
  return state.opened === undefined ? null : (
    <input type="hidden" name={HELD_NAME} value="" />
  );
}
