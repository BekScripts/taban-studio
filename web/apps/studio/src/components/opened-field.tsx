/**
 * The hidden field with the version a site form was opened from, for drawing
 * the form again when the API is down: see `lib/opened-field.ts`.
 *
 * It is measured each time the form is drawn, with the answer then shown, and
 * left out if the post could get too big (`lib/post-size.ts`).
 */
import { useState } from "react";

import type { PartState } from "../lib/answer.ts";
import { postedOf } from "../lib/answer.ts";
import { OPENED_NAME, openedFor } from "../lib/opened-field.ts";
import { fits, postBytes, stateBytes } from "../lib/post-size.ts";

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
  const [first] = useState(() => stateBytes(postedOf(state)));
  // With JavaScript on the form keeps it from then on: no answer repeats it.
  const [held, setHeld] = useState(state.opened ?? opened);
  const whose = openedFor(siteId, state.base, state.part);
  // The page may move on to a newer version while the form stays on its own.
  if (opened !== held && opened?.startsWith(whose) === true) setHeld(opened);

  if (held?.startsWith(whose) !== true) return null;
  const field = { name: OPENED_NAME, value: held };
  return fits(postBytes(state, first, field)) ? (
    <input type="hidden" {...field} />
  ) : null;
}
