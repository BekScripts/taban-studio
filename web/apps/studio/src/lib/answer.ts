/**
 * What a site form's action answers with, split in two (#140).
 *
 * React posts a form's state back with every save, twice with JavaScript on.
 * So the state holds only what is short: `Posted`. Everything else the form
 * is drawn from (labels, hints, options, typed values, errors, the version it
 * carries) is its `Drawing`, which is never posted:
 *
 * - **With JavaScript on** it comes back in the action's reply, and the form
 *   takes it out of the state again before the next post: `calledWithScripts`.
 * - **With JavaScript off** React writes the whole answer into the next page,
 *   to be posted back. So the answer is a `Posted` alone, and the action hands
 *   the drawing to that page beside it: `handed.ts`.
 *
 * An action never reads the state it gets back. Pure, and free of the schema:
 * the form uses it in the browser too.
 */
import type { Unkept } from "./forms.ts";
import { isUnkept } from "./forms.ts";
import type { ShownFailure } from "./respond.ts";
import type { Conflict, EditorState } from "./site-editor/state.ts";
import type { StructureState } from "./structure/state.ts";

/** A part's form, whole: what the server builds, and the form draws. */
export type PartState = EditorState | StructureState;

/** What React posts back of a form's state. */
export interface Posted {
  readonly part: string;
  /** The version the form is drawn from, and saves on top of. */
  readonly base: string;
  /** An answer whose drawing was handed to the page, not a form just opened. */
  readonly answered?: true;
  readonly status?: string;
  readonly saved?: number;
  readonly conflict?: Conflict;
  readonly failure?: ShownFailure;
}

/** What a form is drawn from besides its `Posted`. */
export type Drawing =
  Omit<EditorState, keyof Posted> | Omit<StructureState, keyof Posted>;

/** A drawing as the page gives it to its form, and the version it is of. */
export interface Handed {
  readonly base: string;
  readonly drawing: Drawing;
}

/** Any state a part's form can have. */
export type PartAnswer = PartState | Posted | Unkept;

/** A part's server action, or a stand-in for it. */
export type PartAction = (
  previous: PartAnswer,
  form: FormData,
) => Promise<PartAnswer>;

/** The short half of a state, by name: nothing else can get in. */
export function postedOf(state: Posted): Posted {
  const { part, base, answered, status, saved, conflict, failure } = state;
  return {
    part,
    base,
    ...(answered !== undefined && { answered }),
    ...(status !== undefined && { status }),
    ...(saved !== undefined && { saved }),
    ...(conflict !== undefined && { conflict }),
    ...(failure !== undefined && { failure }),
  };
}

/** The other half, by name too. */
export function drawingOf(state: PartState): Drawing {
  const { label, errors, elsewhere, opened } = state;
  const shared = {
    label,
    errors,
    elsewhere,
    ...(opened !== undefined && { opened }),
  };
  return "tree" in state
    ? { ...shared, tree: state.tree, jump: state.jump }
    : { ...shared, view: state.view };
}

/** The field a post has when the page's script sent it. */
const SCRIPTS_NAME = "with_scripts";

/**
 * Whether the page's script sent a post, and so gets the drawing in the reply.
 * It only picks how the answer travels: anyone may send it.
 */
export function withScripts(form: FormData): boolean {
  return form.has(SCRIPTS_NAME);
}

/** An action as the browser calls it: without the last answer's drawing. */
export function calledWithScripts(action: PartAction): PartAction {
  return (previous, form) => {
    form.set(SCRIPTS_NAME, "1");
    return action(isUnkept(previous) ? previous : postedOf(previous), form);
  };
}

/**
 * What a form shows for an answer, or undefined if the answer's drawing is
 * missing or of another version. The form then says so: it never falls back
 * to the page's own values, which would pass for what was typed.
 *
 * @param first What the page gave the form when it was first drawn.
 */
export function shownFor(
  answer: PartAnswer,
  first: {
    readonly initial: PartState | Unkept;
    readonly handed: Handed | undefined;
  },
): PartState | Unkept | undefined {
  if (isUnkept(answer) || "tree" in answer || "view" in answer) return answer;
  if (answer.answered !== true) return first.initial;
  const { handed } = first;
  return handed?.base === answer.base
    ? { ...handed.drawing, ...answer }
    : undefined;
}
