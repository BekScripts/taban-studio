/**
 * How big a site form's post can get, to decide whether the form can carry
 * the version it was opened from (`opened.ts`) as well (#114).
 *
 * A form's drawing isn't in its post, only the short half of its state
 * (`answer.ts`), which is what keeps a large page far from the limit (#140).
 * Except after an answer with JavaScript off: see `pack.ts`.
 *
 * A server action refuses a post over 256 KB. So that carrying a version
 * never makes a save too big that would have fitted, a form carries one only
 * if its whole post stays within half of that as drawn, and within all of it
 * with every field filled to the most the form lets anyone type.
 *
 * Pure and free of the schema: the form works this out in the browser too.
 */
import type { PartState } from "./answer.ts";
import { postedOf } from "./answer.ts";
import type { Control } from "./site-editor/tree.ts";
import type { StructureState } from "./structure/state.ts";

/** What a server action takes: `bodySizeLimit` in `next.config.ts`. */
export const POST_MAX_BYTES = 256 * 1024;
/** The most a post carrying a version may be as drawn. The rest is for typing. */
export const DRAWN_MAX_BYTES = POST_MAX_BYTES / 2;

/** Around one field in a post: its boundary, its header and the line ends. */
const AROUND_FIELD = 110;
/**
 * What is in every post besides its fields and state: the ids, the button
 * pressed, a conflict's version, a picked palette, the script's mark, and
 * React's own fields.
 */
const AROUND_POST = 3_000;
/** The longest placeholder note: `NOTE_MAX` in `site-editor/schema.ts`. */
const NOTE_LENGTH = 200;
/** The most bytes one unit of `maxLength` takes in UTF-8. */
const UTF8_MAX = 3;

/** One named control: its bytes in a post as drawn, and the most it can take. */
interface Field {
  readonly name: string;
  readonly now: number;
  readonly most: number;
}

export function bytesOf(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * What React posts of a state, in bytes: pass it the state as it travels. An
 * absent value and a leading `$` are spelled out.
 */
export function stateBytes(state: object): number {
  return bytesOf(
    JSON.stringify(state, (_, value: unknown) => {
      if (value === undefined) return "$undefined";
      return typeof value === "string" && value.startsWith("$")
        ? `$${value}`
        : value;
    }),
  );
}

function around(name: string): number {
  return AROUND_FIELD + bytesOf(name);
}

/** A value that can't be typed over: a hidden field. */
function fixed(name: string, value: string): Field {
  const size = around(name) + bytesOf(value);
  return { name, now: size, most: size };
}

/** A line or box of text. A browser sends each line's end as two bytes. */
function typed(name: string, value: string, maxLength: number): Field {
  const now = bytesOf(value.replaceAll(/\r?\n/g, "\r\n"));
  const most = Math.max(now, maxLength * UTF8_MAX);
  return { name, now: around(name) + now, most: around(name) + most };
}

/** A dropdown or a group of radio buttons. */
function choice(name: string, value: string, others: readonly string[]): Field {
  const now = bytesOf(value);
  const most = Math.max(now, ...others.map(bytesOf));
  return { name, now: around(name) + now, most: around(name) + most };
}

/** A box: nothing is posted for an unticked one. */
function box(name: string, checked: boolean): Field {
  const ticked = around(name) + bytesOf("on");
  return { name, now: checked ? ticked : 0, most: ticked };
}

const values = (options: readonly { readonly value: string }[]) =>
  options.map(({ value }) => value);
const ids = (options: readonly { readonly id: string }[]) =>
  options.map(({ id }) => id);

/** The fields `controls.tsx` draws for a control. */
function controlFields(control: Control): readonly Field[] {
  switch (control.kind) {
    case "text":
      return [typed(control.name, control.value, control.maxLength)];
    case "select":
      return [choice(control.name, control.value, values(control.options))];
    case "checkbox":
      return [
        fixed(control.shown.name, control.shown.value),
        box(control.name, control.checked),
      ];
    case "group":
      return control.children.flatMap(controlFields);
    case "fillable": {
      const { waiting, mark, inner } = control;
      return [
        ...(waiting === null
          ? []
          : [typed(waiting.name, waiting.note, NOTE_LENGTH)]),
        ...(waiting !== null || mark === null
          ? []
          : [box(mark.name, false), typed(mark.noteName, "", NOTE_LENGTH)]),
        ...controlFields(inner),
      ];
    }
    case "list":
      return [
        ...(control.count === null
          ? []
          : [fixed(control.count.name, control.count.value)]),
        ...control.items.flatMap(({ from, control: inner }) => [
          ...(from === null ? [] : [fixed(from.name, from.value)]),
          ...controlFields(inner),
        ]),
      ];
    case "readonly":
    case "note":
      return [];
  }
}

/** The fields `structure-form.tsx` draws. */
function viewFields(view: StructureState["view"]): readonly Field[] {
  switch (view.kind) {
    case "look": {
      const { names, values: now } = view;
      return [
        choice(names.theme, now.theme, ids(view.themes)),
        choice(names.palette, now.palette, ids(view.palettes)),
        typed(names.primary, now.primary, 7),
        typed(names.accent, now.accent, 7),
        choice(names.motion, now.motion, ids(view.motions)),
      ];
    }
    case "action":
      return [choice(view.name, view.value, ids(view.choices))];
    case "sections":
      return [
        fixed(view.count.name, view.count.value),
        ...view.rows.flatMap(({ hidden, layout, visibility, needs }) => [
          ...hidden.map(({ name, value }) => fixed(name, value)),
          choice(layout.name, layout.value, values(layout.options)),
          fixed(visibility.shown.name, visibility.shown.value),
          box(visibility.name, visibility.checked),
          ...needs.flatMap(controlFields),
        ]),
        choice(
          view.add.name,
          view.add.chosen.section,
          view.add.groups.flatMap(({ options }) => values(options)),
        ),
        choice(view.add.atName, view.add.chosen.at, values(view.add.at)),
      ];
  }
}

/** The named controls a part's form draws, besides the ids every form has. */
export function fieldsOf(state: PartState): readonly Field[] {
  return "tree" in state ? controlFields(state.tree) : viewFields(state.view);
}

/** The bytes of a part's post, at most: as drawn, and filled to its limits. */
export function postBytes(
  state: PartState,
  /**
   * The bytes of the state the page was first drawn with. With JavaScript on,
   * React posts that one from the page's hidden fields and the newest beside
   * it, so a state counts twice. With JavaScript off it is posted once.
   */
  first: number = stateBytes(postedOf(state)),
  /** The hidden field carrying the version, if the form is to have one. */
  version?: { readonly name: string; readonly value: string },
): { readonly drawn: number; readonly filled: number } {
  const fields = fieldsOf(state);
  const rest =
    AROUND_POST +
    first +
    stateBytes(postedOf(state)) +
    (version === undefined ? 0 : around(version.name) + bytesOf(version.value));
  return {
    drawn: rest + fields.reduce((sum, { now }) => sum + now, 0),
    filled: rest + fields.reduce((sum, { most }) => sum + most, 0),
  };
}

/** Whether a post carrying a version is sure to fit, whatever is typed. */
export function fits({
  drawn,
  filled,
}: {
  readonly drawn: number;
  readonly filled: number;
}): boolean {
  return drawn <= DRAWN_MAX_BYTES && filled <= POST_MAX_BYTES;
}
