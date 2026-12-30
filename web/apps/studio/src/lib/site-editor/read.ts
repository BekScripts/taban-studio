/**
 * Reading a posted part back into a draft, and putting a draft back into the
 * site file.
 *
 * Every name read is made from the compiled schema, never taken from the
 * post, and a value is only ever set under a key the schema declares. A
 * field the form didn't post keeps the version's value: structure, a field
 * not shown (an address while the business only travels), the fixed value
 * of a union. A saved review is copied from the version whatever is posted
 * for it.
 *
 * The checks here are the ones the schema states for a single field, in the
 * team's words: required, length, one of the options, list sizes. Patterns
 * and rules that span fields are Python's, and come back from the API.
 */
import { normalisePhone } from "../forms.ts";

import type { Draft, DraftItem } from "./draft.ts";
import {
  emptyDraft,
  fromDraft,
  isEmpty,
  isPlaceholder,
  isRecord,
  own,
  toDraft,
  variantOf,
} from "./draft.ts";
import type { Part } from "./parts.ts";
import {
  READ_ONLY_ONCE_SAVED,
  conditionOn,
  isFixedList,
  isStructure,
} from "./parts.ts";
import { child, companion, item, segments } from "./paths.ts";
import type {
  FillableNode,
  Json,
  JsonObject,
  ListNode,
  NullableNode,
  ObjectNode,
  SchemaNode,
  TextNode,
} from "./schema.ts";
import { NOTE_MAX } from "./schema.ts";

/** What a post said about a part: the draft, and what's wrong, by path. */
export interface ReadPart {
  readonly draft: Draft;
  readonly errors: ReadonlyMap<string, string>;
}

interface Context {
  readonly form: FormData;
  /** The version being edited. */
  readonly site: JsonObject;
  readonly mediaIds: ReadonlySet<string>;
  readonly errors: Map<string, string>;
  /**
   * Reading an item added in the form: a field missing from the post is
   * empty, not "as the version had it", since the version has no such item.
   */
  readonly strict: boolean;
}

/** A field the post didn't hold, or what it held. */
type Read =
  | { readonly present: false }
  | { readonly present: true; readonly draft: Draft };

const ABSENT: Read = { present: false };

function found(draft: Draft): Read {
  return { present: true, draft };
}

const MESSAGES = {
  fill: "Fill this in.",
  fillOrMark: "Fill this in, or mark it as still to fill in.",
  choose: "Choose one.",
  chooseOption: "Choose one of the options.",
  chooseMedia: "Choose one of the photos or videos.",
  wholeNumber: "Write a whole number.",
  note: "Say what is still needed, and from whom.",
} as const;

function tooLong(max: number): string {
  return `Keep this to ${String(max)} characters.`;
}

/**
 * Reads one string: newlines as `\n` (a browser posts `\r\n`), trimmed, and
 * at most `max` characters, with an error if it was longer.
 */
function readString(
  context: Context,
  name: string,
  path: string,
  max: number,
): string | undefined {
  const raw = context.form.get(name) ?? (context.strict ? "" : null);
  if (typeof raw !== "string") return undefined;
  const value = raw.replaceAll(/\r\n?/g, "\n").trim();
  if (value.length <= max) return value;
  context.errors.set(path, tooLong(max));
  return value.slice(0, max);
}

function readText(
  node: TextNode,
  path: string,
  base: Json | undefined,
  required: boolean,
  context: Context,
): Read {
  const typed = readString(context, path, path, node.maxLength);
  if (typed === undefined) return ABSENT;
  // A value left as it was keeps the version's exact text.
  if (
    typeof base === "string" &&
    base.replaceAll(/\r\n?/g, "\n").trim() === typed
  ) {
    return found(base);
  }
  if (typed === "") {
    if (required) context.errors.set(path, MESSAGES.fill);
    return found("");
  }
  return found(node.input === "tel" ? (normalisePhone(typed) ?? typed) : typed);
}

function readChoice(
  options: readonly (string | number)[],
  path: string,
  required: boolean,
  context: Context,
): Read {
  const raw = readString(context, path, path, 64);
  if (raw === undefined) return ABSENT;
  if (raw === "") {
    if (required) context.errors.set(path, MESSAGES.choose);
    return found("");
  }
  const option = options.find((value) => String(value) === raw);
  if (option === undefined) {
    // Kept as posted, so it isn't taken for "nothing chosen".
    context.errors.set(path, MESSAGES.chooseOption);
    return found(raw);
  }
  return found(option);
}

function readNumber(
  node: Extract<SchemaNode, { kind: "number" }>,
  path: string,
  required: boolean,
  context: Context,
): Read {
  const raw = readString(context, path, path, 16);
  if (raw === undefined) return ABSENT;
  if (raw === "") {
    if (required) context.errors.set(path, MESSAGES.fill);
    return found("");
  }
  if (!/^-?[0-9]{1,15}$/.test(raw)) {
    context.errors.set(path, MESSAGES.wholeNumber);
    return found(raw);
  }
  const value = Number(raw);
  if (node.minimum !== undefined && value < node.minimum) {
    context.errors.set(path, `Use ${String(node.minimum)} or more.`);
  } else if (node.maximum !== undefined && value > node.maximum) {
    context.errors.set(path, `Use ${String(node.maximum)} or less.`);
  }
  return found(value);
}

function readMedia(path: string, required: boolean, context: Context): Read {
  const raw = readString(context, path, path, 64);
  if (raw === undefined) return ABSENT;
  if (raw === "") {
    if (required) context.errors.set(path, MESSAGES.chooseMedia);
    return found("");
  }
  if (!context.mediaIds.has(raw)) {
    context.errors.set(path, MESSAGES.chooseMedia);
    return found(raw);
  }
  return found(raw);
}

function readObject(
  node: ObjectNode,
  path: string,
  base: Json | undefined,
  context: Context,
): Read {
  const saved = isRecord(base) ? base : undefined;
  const draft: Record<string, Draft> = {};
  let present = false;
  for (const spec of node.fields) {
    const fieldPath = child(path, spec.key);
    const savedValue =
      saved === undefined ? undefined : own<Json>(saved, spec.key);
    const read =
      isStructure(fieldPath) || hiddenByCondition(fieldPath, context)
        ? ABSENT
        : readNode(spec.node, fieldPath, savedValue, spec.required, context);
    if (!read.present) {
      if (savedValue !== undefined)
        draft[spec.key] = toDraft(spec.node, savedValue);
      else if (spec.node.kind === "fixed")
        draft[spec.key] = spec.node.value as Draft;
      continue;
    }
    present = true;
    // An optional field left empty stays as the version had it: absent, or
    // empty. One cleared that has a default is left out, so the default holds.
    const empty = isEmpty(spec.node, read.draft);
    if (
      !spec.required &&
      empty &&
      (savedValue === undefined || read.draft === "")
    ) {
      continue;
    }
    draft[spec.key] = read.draft;
  }
  return present ? found(draft) : ABSENT;
}

/**
 * Whether a condition hides a field, as the form showed it: the version and
 * the post both say so. A hidden field is kept as the version has it.
 */
function hiddenByCondition(path: string, context: Context): boolean {
  const condition = conditionOn(path);
  if (condition === undefined) return false;
  const { equals } = condition.when;
  const posted = context.form.get(condition.when.path);
  return (
    valueAt(context.site, condition.when.path) === equals &&
    (posted === null || posted === equals)
  );
}

/** Whether a list's saved items can only be kept, moved or removed. */
function readOnlyOnceSaved(node: SchemaNode): boolean {
  return (
    node.kind === "object" &&
    node.title !== undefined &&
    READ_ONLY_ONCE_SAVED.has(node.title)
  );
}

/** A list position posted in a hidden field, if it is one. */
function position(raw: FormDataEntryValue | null): number | undefined {
  return typeof raw === "string" && /^[0-9]{1,4}$/.test(raw)
    ? Number(raw)
    : undefined;
}

function readList(
  node: ListNode,
  path: string,
  base: Json | undefined,
  context: Context,
): Read {
  const saved = Array.isArray(base) ? (base as readonly Json[]) : [];

  if (isFixedList(path)) {
    const reads = saved.map((entry, index) =>
      readNode(node.item, item(path, index), entry, true, context),
    );
    if (!reads.some((read) => read.present)) return ABSENT;
    return found(
      reads.map((read, index): DraftItem => ({
        from: index,
        value: read.present ? read.draft : toDraft(node.item, saved[index]),
      })),
    );
  }

  const posted = position(
    context.form.get(companion(path, "count")) ?? (context.strict ? "0" : null),
  );
  if (posted === undefined) return ABSENT;
  if (posted > node.maxItems) {
    context.errors.set(path, `Keep this to ${String(node.maxItems)}.`);
  }
  const length = Math.min(posted, node.maxItems);
  const used = new Set<number>();
  const items: DraftItem[] = [];
  for (let index = 0; index < length; index += 1) {
    const itemPath = item(path, index);
    const claimed = position(context.form.get(companion(itemPath, "from")));
    // Each saved item can be claimed once; anything else is a new item.
    const from =
      claimed !== undefined && claimed < saved.length && !used.has(claimed)
        ? claimed
        : null;
    if (from !== null) used.add(from);
    const savedItem = from === null ? undefined : saved[from];
    if (savedItem !== undefined && readOnlyOnceSaved(node.item)) {
      items.push({ from, value: toDraft(node.item, savedItem) });
      continue;
    }
    const read = readNode(
      node.item,
      itemPath,
      savedItem,
      true,
      savedItem === undefined ? { ...context, strict: true } : context,
    );
    items.push({
      from,
      value: read.present
        ? read.draft
        : savedItem === undefined
          ? emptyDraft(node.item)
          : toDraft(node.item, savedItem),
    });
  }
  if (length < node.minItems) {
    context.errors.set(
      path,
      `Keep at least ${String(node.minItems)}: add ${node.minItems - length === 1 ? "one" : "more"}.`,
    );
  }
  return found(items);
}

/** Reads `node` with errors of its own, kept only if `keep` says so. */
function scoped(
  context: Context,
  read: (scope: Context) => Read,
): { readonly read: Read; readonly keep: () => void } {
  const scope: Context = { ...context, errors: new Map() };
  const result = read(scope);
  return {
    read: result,
    keep: () => {
      for (const [path, message] of scope.errors)
        context.errors.set(path, message);
    },
  };
}

function readNullable(
  node: NullableNode,
  path: string,
  base: Json | undefined,
  context: Context,
): Read {
  const inner = scoped(context, (scope) =>
    readNode(node.inner, path, base === null ? undefined : base, false, scope),
  );
  if (!inner.read.present) return ABSENT;
  // Nothing typed is null, and nothing in it is wrong.
  if (isEmpty(node.inner, inner.read.draft)) return found(null);
  inner.keep();
  return inner.read;
}

function readFillable(
  node: FillableNode,
  path: string,
  base: Json | undefined,
  required: boolean,
  context: Context,
): Read {
  const waiting = context.form.get(companion(path, "placeholder"));
  const marked = context.form.get(companion(path, "mark")) === "on";
  const inner = scoped(context, (scope) =>
    readNode(
      node.inner,
      path,
      isPlaceholder(base) ? undefined : base,
      false,
      scope,
    ),
  );
  const typed = inner.read.present && !isEmpty(node.inner, inner.read.draft);

  const placeholder = (name: string): Read => {
    const note = readString(context, name, path, NOTE_MAX) ?? "";
    if (note === "") context.errors.set(path, MESSAGES.note);
    if (isRecord(base) && isPlaceholder(base) && own(base, "note") === note) {
      return found(base);
    }
    return found({ placeholder: true, note });
  };

  // Still to fill in: it stays so until something is typed.
  if (typeof waiting === "string") {
    if (!typed) return placeholder(companion(path, "placeholder"));
    inner.keep();
    return inner.read;
  }
  if (marked) return placeholder(companion(path, "note"));
  if (!inner.read.present) return ABSENT;
  if (!typed) {
    if (required) context.errors.set(path, MESSAGES.fillOrMark);
    return inner.read;
  }
  inner.keep();
  return inner.read;
}

function readNode(
  node: SchemaNode,
  path: string,
  base: Json | undefined,
  required: boolean,
  context: Context,
): Read {
  switch (node.kind) {
    case "text":
      return readText(node, path, base, required, context);
    case "choice":
      return readChoice(node.options, path, required, context);
    case "number":
      return readNumber(node, path, required, context);
    case "boolean":
      return context.strict ||
        typeof context.form.get(companion(path, "shown")) === "string"
        ? found(context.form.get(path) === "on")
        : ABSENT;
    case "media":
      return readMedia(path, required, context);
    case "fixed":
      return ABSENT;
    case "object":
      return readObject(node, path, base, context);
    case "list":
      return readList(node, path, base, context);
    case "union": {
      const variant = variantOf(node, base);
      return variant === undefined
        ? ABSENT
        : readObject(variant, path, base, context);
    }
    case "nullable":
      return readNullable(node, path, base, context);
    case "fillable":
      return readFillable(node, path, base, required, context);
  }
}

/** The value at a path in the site file, through its own properties only. */
export function valueAt(site: JsonObject, path: string): Json | undefined {
  const steps = segments(path);
  if (steps === undefined) return undefined;
  let value: Json | undefined = site;
  for (const step of steps) {
    if (typeof step === "number") {
      value = Array.isArray(value)
        ? (value as readonly Json[])[step]
        : undefined;
    } else {
      value = isRecord(value) ? own<Json>(value, step) : undefined;
    }
    if (value === undefined) return undefined;
  }
  return value;
}

/** The ids of the site's media, which a media field may name. */
export function mediaIdsOf(site: JsonObject): ReadonlySet<string> {
  const media = own<Json>(site, "media");
  const ids = new Set<string>();
  if (!Array.isArray(media)) return ids;
  for (const entry of media as readonly Json[]) {
    const id = isRecord(entry) ? own<Json>(entry, "id") : undefined;
    if (typeof id === "string") ids.add(id);
  }
  return ids;
}

/** Reads a posted part, on top of the version it was opened from. */
export function readPart(
  part: Part,
  site: JsonObject,
  form: FormData,
): ReadPart {
  const context: Context = {
    form,
    site,
    mediaIds: mediaIdsOf(site),
    errors: new Map(),
    strict: false,
  };
  const saved = valueAt(site, part.path);
  const read = readNode(part.node, part.path, saved, true, context);
  return {
    draft: read.present ? read.draft : toDraft(part.node, saved),
    errors: context.errors,
  };
}

function setAt(
  value: Json,
  steps: readonly (string | number)[],
  next: Json,
): Json {
  const [step, ...rest] = steps;
  if (step === undefined) return next;
  if (typeof step === "number") {
    if (!Array.isArray(value))
      throw new Error("the part's path isn't in the site file");
    const list = value as readonly Json[];
    const current = list[step];
    if (current === undefined)
      throw new Error("the part's path isn't in the site file");
    return list.map((entry, index) =>
      index === step ? setAt(current, rest, next) : entry,
    );
  }
  if (!isRecord(value))
    throw new Error("the part's path isn't in the site file");
  return {
    ...value,
    [step]: setAt(own<Json>(value, step) ?? null, rest, next),
  };
}

/**
 * The site file with a part's draft in place of what the version held. A
 * part the version doesn't have, left empty, stays absent.
 */
export function withPart(
  site: JsonObject,
  part: Part,
  draft: Draft,
): JsonObject {
  if (valueAt(site, part.path) === undefined && isEmpty(part.node, draft))
    return site;
  const steps = segments(part.path);
  if (steps === undefined) throw new Error(`not a path: ${part.path}`);
  const next = setAt(site, steps, fromDraft(part.node, draft));
  if (!isRecord(next)) throw new Error("the site file is no longer an object");
  return next;
}
