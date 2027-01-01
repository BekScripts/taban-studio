/**
 * The state of a part's form (the content editor's and the structure
 * controls'), kept so that React posts only the short half of it with
 * JavaScript on: see `lib/answer.ts`.
 */
import { useActionState, useMemo, useState } from "react";

import type { PartAction, PartAnswer, PartState } from "../lib/answer.ts";
import { calledWithScripts, postedOf } from "../lib/answer.ts";
import type { Unkept } from "../lib/forms.ts";
import { isUnkept } from "../lib/forms.ts";
import { unpack } from "../lib/pack.ts";
import { stateBytes } from "../lib/post-size.ts";

/**
 * What a form shows for an answer, or undefined if there is nothing to draw it
 * from. The form then says so: it never falls back to the page's own values,
 * which would pass for what was typed.
 *
 * @param initial What the page opened the form with.
 */
export function shownFor(
  answer: PartAnswer,
  initial: PartState | Unkept,
): PartState | Unkept | undefined {
  if (isUnkept(answer) || "tree" in answer || "view" in answer) return answer;
  if (answer.answered !== true) return initial;
  if (answer.saved !== undefined) {
    // Saved: the page was drawn after it, so it holds the new version.
    return isUnkept(initial) ? undefined : { ...initial, saved: answer.saved };
  }
  const drawing = unpack(answer.drawing);
  return drawing === undefined
    ? undefined
    : { ...drawing, ...postedOf(answer) };
}

export function usePartForm({
  action,
  initial,
  postTo,
}: {
  readonly action: PartAction;
  readonly initial: PartState | Unkept;
  readonly postTo: string | undefined;
}) {
  // The page may be drawn again for a newer version: what is edited stays.
  const [opening] = useState(initial);
  const [answer, formAction, pending] = useActionState<PartAnswer, FormData>(
    // On the server this must be the action itself: React writes its name into
    // the page, and that is what a browser with JavaScript off posts to.
    typeof document === "undefined" ? action : calledWithScripts(action),
    isUnkept(initial) ? initial : postedOf(initial),
    postTo,
  );
  // React posts this one from the page's hidden fields, whatever comes later.
  const [first] = useState(() => stateBytes(answer));
  const shown = useMemo(() => shownFor(answer, opening), [answer, opening]);
  return {
    /** A new object for each answer. */
    answer,
    /** The form to draw, or undefined if the answer's drawing was lost. */
    shown,
    /** The bytes of the state the page was first drawn with. */
    first,
    formAction,
    pending,
  };
}
