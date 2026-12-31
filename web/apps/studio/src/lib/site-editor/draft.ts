/**
 * A draft: a part of the site file as the form holds it between posts.
 *
 * It is the site file's JSON, except that each list is a list of items that
 * remember where they came from: `from` is the item's position in the
 * version being edited, or null for an item added in this form. That is how
 * a saved item keeps whatever the form doesn't show, and how a saved review
 * stays exactly as it was. An empty field is `""` until it is read.
 */
import type {
  Json,
  JsonObject,
  ListNode,
  ObjectNode,
  SchemaNode,
} from "./schema.ts";
import type { Segment } from "./paths.ts";
import { segments, within } from "./paths.ts";

/** One item of a list in a draft. */
export interface DraftItem {
  readonly from: number | null;
  readonly value: Draft;
}

/** A part of the site file, as the form holds it. */
export type Draft =
  | null
  | boolean
  | number
  | string
  | readonly DraftItem[]
  | { readonly [key: string]: Draft };

/** A draft object. */
export type DraftObject = Readonly<Record<string, Draft>>;

/** Whether a value is a JSON or draft object, not a list. */
export function isRecord(
  value: Json | Draft | undefined,
): value is JsonObject & DraftObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a value is a placeholder: an object with a `placeholder` key. */
export function isPlaceholder(value: Json | Draft | undefined): boolean {
  return isRecord(value) && Object.hasOwn(value, "placeholder");
}

/** A property of an object, only if it is the object's own. */
export function own<T extends Json | Draft>(
  value: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

/** The variant of a union a value is, by its discriminator. */
export function variantOf(
  node: Extract<SchemaNode, { kind: "union" }>,
  value: Json | Draft | undefined,
): ObjectNode | undefined {
  if (!isRecord(value)) return undefined;
  const tag = own<Json | Draft>(value, node.discriminator);
  return typeof tag === "string" ? node.variants.get(tag) : undefined;
}

/** A saved value as a draft. */
export function toDraft(node: SchemaNode, value: Json | undefined): Draft {
  if (value === undefined) return null;
  switch (node.kind) {
    case "list":
      return Array.isArray(value)
        ? (value as readonly Json[]).map((entry, index) => ({
            from: index,
            value: toDraft(node.item, entry),
          }))
        : [];
    case "object":
      return isRecord(value) ? objectDraft(node, value) : null;
    case "union": {
      const variant = variantOf(node, value);
      return variant !== undefined && isRecord(value)
        ? objectDraft(variant, value)
        : null;
    }
    case "nullable":
      return value === null ? null : toDraft(node.inner, value);
    case "fillable":
      return isPlaceholder(value)
        ? (value as DraftObject)
        : toDraft(node.inner, value);
    default:
      return value as Draft;
  }
}

function objectDraft(node: ObjectNode, value: JsonObject): DraftObject {
  const draft: Record<string, Draft> = {};
  for (const spec of node.fields) {
    const entry = own<Json>(value, spec.key);
    if (entry !== undefined) draft[spec.key] = toDraft(spec.node, entry);
  }
  return draft;
}

/** A draft as the site file's JSON. */
export function fromDraft(node: SchemaNode, draft: Draft): Json {
  switch (node.kind) {
    case "list":
      return Array.isArray(draft)
        ? (draft as readonly DraftItem[]).map((entry) =>
            fromDraft(node.item, entry.value),
          )
        : [];
    case "object":
      return isRecord(draft) ? objectJson(node, draft) : null;
    case "union": {
      const variant = variantOf(node, draft);
      return variant !== undefined && isRecord(draft)
        ? objectJson(variant, draft)
        : null;
    }
    case "nullable":
      return draft === null ? null : fromDraft(node.inner, draft);
    case "fillable":
      return isPlaceholder(draft)
        ? (draft as JsonObject)
        : fromDraft(node.inner, draft);
    default:
      return draft as Json;
  }
}

function objectJson(node: ObjectNode, draft: DraftObject): JsonObject {
  const json: Record<string, Json> = {};
  for (const spec of node.fields) {
    const entry = own<Draft>(draft, spec.key);
    if (entry !== undefined) json[spec.key] = fromDraft(spec.node, entry);
  }
  return json;
}

/**
 * A new, empty value: what an added list item starts as. Nothing is filled
 * in and nothing is a placeholder: the team types every value.
 *
 * Raises:
 *   Error: the node is a union, whose variant a new item can't choose.
 */
export function emptyDraft(node: SchemaNode): Draft {
  switch (node.kind) {
    case "object": {
      const draft: Record<string, Draft> = {};
      for (const spec of node.fields) {
        if (spec.node.kind === "fixed") {
          draft[spec.key] = spec.node.value as Draft;
        } else if (spec.required || spec.node.kind !== "nullable") {
          draft[spec.key] = emptyDraft(spec.node);
        }
      }
      return draft;
    }
    case "list":
      return Array.from({ length: node.minItems }, () => ({
        from: null,
        value: emptyDraft(node.item),
      }));
    case "nullable":
      return null;
    case "fillable":
      return emptyDraft(node.inner);
    case "fixed":
      return node.value as Draft;
    case "boolean":
      return false;
    case "union":
      throw new Error("a new item can't choose a variant");
    default:
      return "";
  }
}

/**
 * Whether a draft holds nothing typed: an empty string, null, no items, or
 * an object holding only those (and its fixed values).
 */
export function isEmpty(node: SchemaNode, draft: Draft | undefined): boolean {
  if (draft === undefined || draft === null || draft === "") return true;
  switch (node.kind) {
    case "list":
      return Array.isArray(draft) && draft.length === 0;
    case "object":
      return (
        isRecord(draft) &&
        node.fields.every(
          (spec) =>
            spec.node.kind === "fixed" ||
            isEmpty(spec.node, own(draft, spec.key)),
        )
      );
    case "nullable":
    case "fillable":
      return !isPlaceholder(draft) && isEmpty(node.inner, draft);
    default:
      return false;
  }
}

/** What an intent asks for: change a list, or save. */
export type Intent =
  | { readonly kind: "save" }
  | { readonly kind: "overwrite" }
  | { readonly kind: "add"; readonly path: string }
  | { readonly kind: "remove" | "up" | "down"; readonly path: string };

/** Reads an intent's value, as `add:pages[0].sections[3].items`. */
export function parseIntent(value: string): Intent | undefined {
  if (value === "" || value === "save") return { kind: "save" };
  if (value === "overwrite") return { kind: "overwrite" };
  const colon = value.indexOf(":");
  const verb = value.slice(0, colon);
  const path = value.slice(colon + 1);
  if (colon < 0 || segments(path) === undefined) return undefined;
  if (verb === "add") return { kind: "add", path };
  if (verb === "remove" || verb === "up" || verb === "down") {
    return { kind: verb, path };
  }
  return undefined;
}

/** The list a step reaches, and the node that describes its items. */
type Edit = (
  node: ListNode,
  items: readonly DraftItem[],
) => readonly DraftItem[] | undefined;

/**
 * Changes the list at `steps`, under `node`. Undefined if the path doesn't
 * lead to a list, or the change isn't allowed.
 */
function editList(
  node: SchemaNode,
  draft: Draft,
  steps: readonly Segment[],
  edit: Edit,
): Draft | undefined {
  const [step, ...rest] = steps;
  if (step === undefined) {
    return node.kind === "list" && Array.isArray(draft)
      ? edit(node, draft as readonly DraftItem[])
      : undefined;
  }
  switch (node.kind) {
    case "list": {
      if (typeof step !== "number" || !Array.isArray(draft)) return undefined;
      const items = draft as readonly DraftItem[];
      const target = items[step];
      if (target === undefined) return undefined;
      const changed = editList(node.item, target.value, rest, edit);
      if (changed === undefined) return undefined;
      return items.map((entry, index) =>
        index === step ? { from: entry.from, value: changed } : entry,
      );
    }
    case "object":
    case "union": {
      const object = node.kind === "object" ? node : variantOf(node, draft);
      if (
        object === undefined ||
        typeof step !== "string" ||
        !isRecord(draft)
      ) {
        return undefined;
      }
      const spec = object.fields.find((field) => field.key === step);
      const value = own(draft, step);
      if (spec === undefined || value === undefined) return undefined;
      const changed = editList(spec.node, value, rest, edit);
      return changed === undefined ? undefined : { ...draft, [step]: changed };
    }
    case "nullable":
    case "fillable":
      return isPlaceholder(draft) || draft === null
        ? undefined
        : editList(node.inner, draft, steps, edit);
    default:
      return undefined;
  }
}

/** Whether a list may grow or shrink here: see `isFixedList`. */
export type Fixed = (listPath: string) => boolean;

/**
 * Applies an add, remove or move to a draft. `root` is the part's own path,
 * and `path` is a list (to add) or an item (to remove or move) inside it.
 * Undefined if the intent doesn't fit the draft.
 */
export function applyIntent(
  node: SchemaNode,
  root: string,
  draft: Draft,
  intent: Exclude<Intent, { kind: "save" | "overwrite" }>,
  fixed: Fixed,
): Draft | undefined {
  if (!within(intent.path, root)) return undefined;
  const all = segments(intent.path);
  const base = segments(root);
  if (all === undefined || base === undefined) return undefined;
  const steps = all.slice(base.length);

  if (intent.kind === "add") {
    if (fixed(intent.path)) return undefined;
    return editList(node, draft, steps, (list, items) => {
      if (items.length >= list.maxItems || list.item.kind === "union")
        return undefined;
      return [...items, { from: null, value: emptyDraft(list.item) }];
    });
  }

  const index = steps.at(-1);
  if (typeof index !== "number") return undefined;
  const listPath = intent.path.slice(0, intent.path.lastIndexOf("["));
  if (fixed(listPath)) return undefined;
  return editList(node, draft, steps.slice(0, -1), (list, items) => {
    if (index >= items.length) return undefined;
    if (intent.kind === "remove") {
      if (items.length <= list.minItems) return undefined;
      return items.filter((_, position) => position !== index);
    }
    const other = intent.kind === "up" ? index - 1 : index + 1;
    const here = items[index];
    const there = items[other];
    if (here === undefined || there === undefined) return undefined;
    return items.map((entry, position) =>
      position === index ? there : position === other ? here : entry,
    );
  });
}
