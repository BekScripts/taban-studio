/**
 * Building the editor's form for one part, from the compiled schema and a
 * draft. Pure: the server builds it on opening a part and after each post,
 * and the client component draws it.
 *
 * Labels come from the schema's names (`words.ts`), hints from its
 * descriptions. A field the editor doesn't offer is left out (structure), or
 * shown as a note saying why (`CONDITIONS`). A saved review is shown, not
 * offered for editing.
 */
import type { Draft, DraftItem, DraftObject } from "./draft.ts";
import {
  emptyDraft,
  isPlaceholder,
  isRecord,
  own,
  variantOf,
} from "./draft.ts";
import type { MediaOption } from "./media.ts";
import { mediaLabel } from "./media.ts";
import type { Part } from "./parts.ts";
import {
  READ_ONLY_ONCE_SAVED,
  conditionOn,
  isFixedList,
  isStructure,
} from "./parts.ts";
import { valueAt } from "./read.ts";
import { child, companion, fieldId, item, segments } from "./paths.ts";
import type {
  FieldSpec,
  JsonObject,
  ListNode,
  ObjectNode,
  SchemaNode,
} from "./schema.ts";
import type {
  Action,
  Control,
  GroupControl,
  ListItemControl,
  Option,
} from "./tree.ts";
import {
  article,
  labelForKey,
  labelForTitle,
  labelForValue,
  singular,
} from "./words.ts";

/** What a part's form is drawn from. */
export interface RenderInput {
  readonly part: Part;
  /** The version being edited. */
  readonly site: JsonObject;
  readonly draft: Draft;
  /** Errors by path, already placed on fields this form shows. */
  readonly errors: ReadonlyMap<string, string>;
  readonly media: readonly MediaOption[];
}

interface Context extends RenderInput {
  /** The draft's value at a path inside the part. */
  readonly drafted: (path: string) => Draft | undefined;
}

/** A field's label and hint. */
interface Words {
  readonly label: string;
  readonly hint: string | undefined;
}

const SUMMARY_LENGTH = 60;
const HIDDEN_TAG = "Hidden: not on the site";
const FILL_IT_IN = "Fill it in";

/** The draft at `path`, walking from the part's own draft. */
function draftAt(
  partPath: string,
  draft: Draft,
  path: string,
): Draft | undefined {
  const base = segments(partPath);
  const all = segments(path);
  if (base === undefined || all === undefined) return undefined;
  let value: Draft | undefined = draft;
  for (const step of all.slice(base.length)) {
    if (typeof step === "number") {
      value = Array.isArray(value)
        ? (value as readonly DraftItem[])[step]?.value
        : undefined;
    } else {
      value = isRecord(value) ? own<Draft>(value, step) : undefined;
    }
    if (value === undefined) return undefined;
  }
  return value;
}

/** A draft string, or empty for anything else. */
function asText(value: Draft | undefined): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

/** The first line of text the form shows in an object, to tell items apart. */
function summary(
  node: ObjectNode,
  path: string,
  value: Draft | undefined,
): string | undefined {
  if (!isRecord(value)) return undefined;
  for (const spec of node.fields) {
    if (isStructure(child(path, spec.key))) continue;
    const inner = spec.node.kind === "fillable" ? spec.node.inner : spec.node;
    if (inner.kind !== "text" || inner.input !== "text") continue;
    const text = own(value, spec.key);
    if (typeof text === "string" && text !== "") {
      const line = text.split("\n")[0] ?? "";
      return line.length > SUMMARY_LENGTH
        ? `${line.slice(0, SUMMARY_LENGTH - 1)}…`
        : line;
    }
  }
  return undefined;
}

/** What one item of a list is called, as "FAQ item" or "Section". */
function itemLabel(list: Words, node: SchemaNode): string {
  if (node.kind === "media") return "Photo or video";
  if (node.kind === "object" && node.title !== undefined)
    return labelForTitle(node.title);
  return singular(list.label);
}

function readOnlyOnceSaved(node: SchemaNode): boolean {
  return (
    node.kind === "object" &&
    node.title !== undefined &&
    READ_ONLY_ONCE_SAVED.has(node.title)
  );
}

function choiceOptions(
  options: readonly (string | number)[],
  required: boolean,
): Option[] {
  return [
    { value: "", label: required ? "Choose…" : "None" },
    ...options.map((value) => ({
      value: String(value),
      label: labelForValue(value),
    })),
  ];
}

function renderNode(
  node: SchemaNode,
  path: string,
  value: Draft | undefined,
  words: Words,
  required: boolean,
  context: Context,
): Control | null {
  const id = fieldId(path);
  const error = context.errors.get(path);
  switch (node.kind) {
    case "text":
    case "number":
      return {
        kind: "text",
        path,
        id,
        error,
        name: path,
        label: words.label,
        hint: words.hint,
        value: asText(value),
        input: node.kind === "number" ? "number" : node.input,
        lines: node.kind === "number" ? 1 : node.lines,
        maxLength: node.kind === "number" ? 16 : node.maxLength,
        required,
      };
    case "choice":
      return {
        kind: "select",
        path,
        id,
        error,
        name: path,
        label: words.label,
        hint: words.hint,
        value: asText(value),
        options: choiceOptions(node.options, required),
        chosen: undefined,
      };
    case "media": {
      const chosen = context.media.find((option) => option.id === value);
      return {
        kind: "select",
        path,
        id,
        error,
        name: path,
        label: words.label,
        hint: words.hint,
        value: asText(value),
        options: [
          { value: "", label: required ? "Choose…" : "None" },
          ...context.media.map((option) => ({
            value: option.id,
            label: mediaLabel(option),
          })),
        ],
        chosen: chosen?.alt,
      };
    }
    case "boolean":
      return {
        kind: "checkbox",
        path,
        id,
        error,
        name: path,
        shown: { name: companion(path, "shown"), value: "1" },
        label: words.label,
        hint: words.hint,
        checked: value === true,
      };
    case "fixed":
      return null;
    case "object":
      return renderObject(node, path, value, words, undefined, context);
    case "union": {
      const variant = variantOf(node, value);
      if (variant === undefined) return null;
      return renderObject(variant, path, value, words, undefined, context);
    }
    case "list":
      return renderList(node, path, value, words, context);
    case "nullable":
      return renderNode(node.inner, path, value, words, false, context);
    case "fillable": {
      if (isPlaceholder(value) && isRecord(value)) {
        const note = own(value, "note");
        const inner = renderNode(
          node.inner,
          path,
          emptyDraft(node.inner),
          { label: FILL_IT_IN, hint: words.hint },
          false,
          { ...context, errors: withoutPath(context.errors, path) },
        );
        if (inner === null) return null;
        return {
          kind: "fillable",
          path,
          id: `${id}-fillable`,
          error: undefined,
          label: words.label,
          waiting: {
            name: companion(path, "placeholder"),
            id: `${id}-placeholder`,
            note: typeof note === "string" ? note : "",
            error,
          },
          mark: null,
          inner,
        };
      }
      const inner = renderNode(
        node.inner,
        path,
        value,
        words,
        required,
        context,
      );
      if (inner === null) return null;
      return {
        kind: "fillable",
        path,
        id: `${id}-fillable`,
        error: undefined,
        label: words.label,
        waiting: null,
        mark: {
          name: companion(path, "mark"),
          id: `${id}-mark`,
          noteName: companion(path, "note"),
          noteId: `${id}-note`,
        },
        inner,
      };
    }
  }
}

function withoutPath(
  errors: ReadonlyMap<string, string>,
  path: string,
): ReadonlyMap<string, string> {
  if (!errors.has(path)) return errors;
  const rest = new Map(errors);
  rest.delete(path);
  return rest;
}

/** Whether a condition hides a field: in the version and in the draft. */
function hiddenByCondition(path: string, context: Context): string | undefined {
  const condition = conditionOn(path);
  if (condition === undefined) return undefined;
  const saved = valueAt(context.site, condition.when.path);
  const drafted = context.drafted(condition.when.path);
  const equals = condition.when.equals;
  return saved === equals && (drafted === undefined || drafted === equals)
    ? condition.note
    : undefined;
}

function renderObject(
  node: ObjectNode,
  path: string,
  value: Draft | undefined,
  words: Words,
  legend: string | undefined,
  context: Context,
): GroupControl {
  const draft: DraftObject = isRecord(value) ? value : {};
  const children = node.fields.flatMap((spec: FieldSpec): Control[] => {
    const fieldPath = child(path, spec.key);
    if (isStructure(fieldPath)) return [];
    const fieldWords = { label: labelForKey(spec.key), hint: spec.description };
    const note = hiddenByCondition(fieldPath, context);
    if (note !== undefined) {
      return [
        {
          kind: "note",
          path: fieldPath,
          id: fieldId(fieldPath),
          error: context.errors.get(fieldPath),
          label: fieldWords.label,
          text: note,
        },
      ];
    }
    const control = renderNode(
      spec.node,
      fieldPath,
      own(draft, spec.key),
      fieldWords,
      spec.required,
      context,
    );
    return control === null ? [] : [control];
  });
  return {
    kind: "group",
    path,
    id: fieldId(path),
    error: context.errors.get(path),
    legend: legend ?? words.label,
    hint: words.hint,
    tag: own(draft, "hidden") === true ? HIDDEN_TAG : undefined,
    children,
  };
}

function renderList(
  node: ListNode,
  path: string,
  value: Draft | undefined,
  words: Words,
  context: Context,
): Control {
  const items = Array.isArray(value) ? (value as readonly DraftItem[]) : [];
  const fixed = isFixedList(path);
  const label = itemLabel(words, node.item);
  const readOnly = readOnlyOnceSaved(node.item);

  const rendered = items.flatMap((entry, index): ListItemControl[] => {
    const itemPath = item(path, index);
    const position = String(index + 1);
    const object =
      node.item.kind === "object"
        ? node.item
        : node.item.kind === "union"
          ? variantOf(node.item, entry.value)
          : undefined;
    const name =
      node.item.kind === "union" && object?.title !== undefined
        ? `${label} ${position}: ${labelForTitle(object.title).replace(/ section$/, "")}`
        : `${label} ${position}`;
    const about =
      object === undefined ? undefined : summary(object, itemPath, entry.value);
    const legend = about === undefined ? name : `${name}: ${about}`;

    let control: Control | null;
    if (readOnly && entry.from !== null && object !== undefined) {
      control = renderSaved(object, itemPath, entry.value, legend, context);
    } else if (object !== undefined) {
      control = renderObject(
        object,
        itemPath,
        entry.value,
        { label: legend, hint: undefined },
        legend,
        context,
      );
    } else {
      control = renderNode(
        node.item,
        itemPath,
        entry.value,
        { label: legend, hint: undefined },
        true,
        context,
      );
    }
    if (control === null) return [];

    const actions: Action[] = [];
    if (!fixed) {
      if (index > 0)
        actions.push({ intent: `up:${itemPath}`, label: `Move up: ${name}` });
      if (index < items.length - 1) {
        actions.push({
          intent: `down:${itemPath}`,
          label: `Move down: ${name}`,
        });
      }
      if (items.length > node.minItems) {
        actions.push({
          intent: `remove:${itemPath}`,
          label: `Remove: ${name}`,
        });
      }
    }
    return [
      {
        path: itemPath,
        id: `${fieldId(itemPath)}-item`,
        from: fixed
          ? null
          : {
              name: companion(itemPath, "from"),
              value: entry.from === null ? "new" : String(entry.from),
            },
        control,
        actions,
      },
    ];
  });

  const canAdd =
    !fixed && items.length < node.maxItems && node.item.kind !== "union";
  const lower = label.startsWith("FAQ")
    ? label
    : label.charAt(0).toLowerCase() + label.slice(1);
  return {
    kind: "list",
    path,
    id: fieldId(path),
    error: context.errors.get(path),
    legend: words.label,
    hint: words.hint,
    count: fixed
      ? null
      : { name: companion(path, "count"), value: String(items.length) },
    items: rendered,
    add: canAdd
      ? { intent: `add:${path}`, label: `Add ${article(lower)} ${lower}` }
      : null,
  };
}

/** A saved item that can't be edited: its values, shown. */
function renderSaved(
  node: ObjectNode,
  path: string,
  value: Draft,
  legend: string,
  context: Context,
): GroupControl {
  const draft: DraftObject = isRecord(value) ? value : {};
  const children = node.fields.flatMap((spec): Control[] => {
    const entry = own(draft, spec.key);
    if (entry === undefined || entry === null || spec.node.kind === "fixed")
      return [];
    const fieldPath = child(path, spec.key);
    return [
      {
        kind: "readonly",
        path: fieldPath,
        id: fieldId(fieldPath),
        error: context.errors.get(fieldPath),
        label: labelForKey(spec.key),
        value:
          typeof entry === "string" && spec.node.kind === "choice"
            ? labelForValue(entry)
            : asText(entry),
      },
    ];
  });
  return {
    kind: "group",
    path,
    id: fieldId(path),
    error: context.errors.get(path),
    legend,
    hint: "Saved reviews can't be changed: they are the reviewer's own words. To correct one, remove it and add it again as published.",
    tag: undefined,
    children,
  };
}

/** Builds the form for a part. */
export function renderPart(input: RenderInput): GroupControl {
  const context: Context = {
    ...input,
    drafted: (path) => draftAt(input.part.path, input.draft, path),
  };
  const { part } = input;
  const words = { label: part.label, hint: undefined };
  if (part.node.kind === "object") {
    return renderObject(
      part.node,
      part.path,
      input.draft,
      words,
      part.label,
      context,
    );
  }
  const control = renderNode(
    part.node,
    part.path,
    input.draft,
    words,
    true,
    context,
  );
  return {
    kind: "group",
    path: part.path,
    // The list inside it has the path's own id, which the links go to.
    id: `${fieldId(part.path)}-part`,
    error: input.errors.get(part.path),
    legend: part.label,
    hint: undefined,
    tag: undefined,
    children: control === null ? [] : [control],
  };
}

/** Every path a form shows a control for, where an error can be placed. */
export function pathsOf(control: Control): Set<string> {
  const paths = new Set<string>();
  const visit = (current: Control): void => {
    paths.add(current.path);
    if (current.kind === "group") current.children.forEach(visit);
    if (current.kind === "fillable") visit(current.inner);
    if (current.kind === "list") {
      for (const entry of current.items) {
        paths.add(entry.path);
        visit(entry.control);
      }
    }
  };
  visit(control);
  return paths;
}

/** A link in the error summary: the field, what it's called, what's wrong. */
export interface ErrorLink {
  readonly id: string;
  readonly label: string;
  readonly message: string;
}

/** Every error a form shows, in the order the form shows them. */
export function errorLinks(control: Control): ErrorLink[] {
  const links: ErrorLink[] = [];
  const visit = (current: Control): void => {
    const label =
      current.kind === "group" || current.kind === "list"
        ? current.legend
        : current.label;
    if (current.error !== undefined) {
      links.push({ id: current.id, label, message: current.error });
    }
    if (current.kind === "group") current.children.forEach(visit);
    if (current.kind === "fillable") {
      if (current.waiting?.error !== undefined) {
        links.push({
          id: current.waiting.id,
          label,
          message: current.waiting.error,
        });
      }
      visit(current.inner);
    }
    if (current.kind === "list") {
      for (const entry of current.items) visit(entry.control);
    }
  };
  visit(control);
  return links;
}

/** A link in a part's jump list. */
export interface JumpLink {
  readonly id: string;
  readonly label: string;
}

/**
 * The jump list for a long part: each item of a list directly in it whose
 * items are groups, as a page's sections or the photos and videos.
 */
export function jumpLinks(tree: GroupControl): JumpLink[] {
  return tree.children.flatMap((child) =>
    child.kind === "list"
      ? child.items.flatMap((entry) =>
          entry.control.kind === "group"
            ? [{ id: entry.id, label: entry.control.legend }]
            : [],
        )
      : [],
  );
}
