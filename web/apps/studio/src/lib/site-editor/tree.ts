/**
 * The content editor's form, described as data. The server builds it from
 * the compiled schema and a draft (`render.ts`); the client component only
 * draws it, so the schema never reaches the browser.
 *
 * Every control's `path` is its place in the site file, and every input's
 * `name` is that path, or the path with a `~role` for the controls that go
 * with a field: a placeholder's note, a list's count, an item's origin.
 */
import type { TextInput } from "./schema.ts";

/** A choice in a select. */
export interface Option {
  readonly value: string;
  readonly label: string;
}

/** A hidden input. */
export interface Hidden {
  readonly name: string;
  readonly value: string;
}

/** A submit button that changes the draft without saving it. */
export interface Action {
  /** The `intent` posted: `add:<list>`, `remove:<item>`, `up:` or `down:`. */
  readonly intent: string;
  readonly label: string;
}

interface Common {
  readonly path: string;
  readonly id: string;
  readonly error: string | undefined;
}

/** A line or box of text. */
export interface TextControl extends Common {
  readonly kind: "text";
  readonly name: string;
  readonly label: string;
  readonly hint: string | undefined;
  readonly value: string;
  readonly input: TextInput | "number";
  readonly lines: 1 | 3 | 8;
  readonly maxLength: number;
  readonly required: boolean;
}

/** One of a fixed set, or a photo or video from the site's media. */
export interface SelectControl extends Common {
  readonly kind: "select";
  readonly name: string;
  readonly label: string;
  readonly hint: string | undefined;
  readonly value: string;
  readonly options: readonly Option[];
  /** For a photo or video: the chosen one's alt text. */
  readonly chosen: string | undefined;
}

/** Yes or no. */
export interface CheckboxControl extends Common {
  readonly kind: "checkbox";
  readonly name: string;
  /** Posted with the box, so an unticked box is told from one not shown. */
  readonly shown: Hidden;
  readonly label: string;
  readonly hint: string | undefined;
  readonly checked: boolean;
}

/** An object: a fieldset of its fields. */
export interface GroupControl extends Common {
  readonly kind: "group";
  readonly legend: string;
  readonly hint: string | undefined;
  /** A short status beside the legend, as "Hidden: not on the site". */
  readonly tag: string | undefined;
  readonly children: readonly Control[];
}

/** A field that may be a placeholder: "still to fill in". */
export interface FillableControl extends Common {
  readonly kind: "fillable";
  readonly label: string;
  /** Set while it is a placeholder: its note, which can be edited. */
  readonly waiting: {
    readonly name: string;
    readonly id: string;
    readonly note: string;
    readonly error: string | undefined;
  } | null;
  /** Set while it has a value: the box that marks it still to fill in. */
  readonly mark: {
    readonly name: string;
    readonly id: string;
    readonly noteName: string;
    readonly noteId: string;
  } | null;
  /** The value's own field: empty, and labelled "Fill it in", while waiting. */
  readonly inner: Control;
}

/** One item of a list. */
export interface ListItemControl {
  readonly path: string;
  readonly id: string;
  /** Where it came from in the version, posted back with it. */
  readonly from: Hidden | null;
  readonly control: Control;
  readonly actions: readonly Action[];
}

/** A list: its items, in order, and a button to add one. */
export interface ListControl extends Common {
  readonly kind: "list";
  readonly legend: string;
  readonly hint: string | undefined;
  /** How many items are posted; null for a list whose length is structure. */
  readonly count: Hidden | null;
  readonly items: readonly ListItemControl[];
  readonly add: Action | null;
}

/** A value shown but never posted: a saved review's words. */
export interface ReadOnlyControl extends Common {
  readonly kind: "readonly";
  readonly label: string;
  readonly value: string;
}

/** A note where a field would be, saying why it isn't offered. */
export interface NoteControl extends Common {
  readonly kind: "note";
  readonly label: string;
  readonly text: string;
}

/** Any control in the editor's form. */
export type Control =
  | TextControl
  | SelectControl
  | CheckboxControl
  | GroupControl
  | FillableControl
  | ListControl
  | ReadOnlyControl
  | NoteControl;
