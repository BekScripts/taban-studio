/**
 * The state of a part's form (the content editor's and the structure
 * controls'), kept so that React posts only the short half of it: see
 * `lib/answer.ts`.
 */
import { useActionState, useState } from "react";

import type {
  Handed,
  PartAction,
  PartAnswer,
  PartState,
} from "../lib/answer.ts";
import { calledWithScripts, postedOf, shownFor } from "../lib/answer.ts";
import type { Unkept } from "../lib/forms.ts";
import { isUnkept } from "../lib/forms.ts";

export function usePartForm({
  action,
  initial,
  postTo,
  handed,
}: {
  readonly action: PartAction;
  readonly initial: PartState | Unkept;
  readonly postTo: string | undefined;
  readonly handed: Handed | undefined;
}) {
  // The page may be drawn again for a newer version: what is edited stays.
  const [first] = useState({ initial, handed });
  const [answer, formAction, pending] = useActionState<PartAnswer, FormData>(
    // On the server this must be the action itself: React writes its name into
    // the page, and that is what a browser with JavaScript off posts to.
    typeof document === "undefined" ? action : calledWithScripts(action),
    isUnkept(initial) ? initial : postedOf(initial),
    postTo,
  );
  return {
    /** A new object for each answer. */
    answer,
    /** The form to draw, or undefined if the answer's drawing was lost. */
    shown: shownFor(answer, first),
    formAction,
    pending,
  };
}
