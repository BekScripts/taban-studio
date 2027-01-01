/**
 * An answer as it travels with JavaScript off (#140): its short half, and its
 * drawing packed small beside it if the next post is sure to fit.
 *
 * React writes that answer into the one page it draws for this request, and
 * the browser posts it back. So nothing is kept on the server between an
 * action and its page, and an answer can't reach another page. Never keep a
 * drawing, or anything else of a request, in a variable of a module: a test
 * fails on it (`module-state.test.ts`).
 *
 * A drawing repeats itself: the same few field names on every control, the
 * same options on every picker. `pack` writes each of those once:
 *
 *     [format, checksum, shapes, shared, root]
 *
 * `shapes` are the lists of field names, `shared` the values used more than
 * once. In `root` and `shared`, text, numbers, true, false and null are
 * themselves, and a list is one of:
 *
 * - `[]`: undefined;
 * - `[0, ...items]`: a list;
 * - `[n, ...values]`: an object with the names in shape `n`, counted from 1;
 * - `[-n]`: shared value `n`, counted from 1, itself using only earlier ones.
 *
 * `unpack` is only for an answer of our own action, when its form is drawn.
 * An action never reads what a browser posts back of it.
 */
import type { Drawing, PartState, Posted } from "./answer.ts";
import { drawingOf, postedOf } from "./answer.ts";
import { OPENED_NAME } from "./opened-field.ts";
import {
  bytesOf,
  POST_MAX_BYTES,
  fits,
  postBytes,
  stateBytes,
} from "./post-size.ts";

/** Change it with any change to the format. */
const FORMAT = "drawing/1";
/** A value this short is written out each time. */
const SHORT = 8;
/** The most a drawing may unpack to, in values and characters. */
const UNPACKED_MAX = 2 ** 20;

type Node = string | number | boolean | null | readonly Node[];
/** A drawing, packed. */
export type Packed = readonly [
  format: string,
  checksum: number,
  shapes: readonly (readonly string[])[],
  shared: readonly Node[],
  root: Node,
];

/** Tells a damaged text from a whole one (FNV-1a). Not a signature. */
function checksumOf(text: string): number {
  let sum = 0x811c9dc5;
  for (let at = 0; at < text.length; at++)
    sum = Math.imul(sum ^ text.charCodeAt(at), 0x01000193);
  return sum >>> 0;
}

/** Packs a drawing. The same drawing always gives the same bytes. */
export function pack(drawing: Drawing): Packed {
  const shapes: string[][] = [];
  const shapeOf = new Map<string, number>();
  const nodeOf = (value: unknown): Node => {
    if (value === undefined) return [];
    if (Array.isArray(value)) return [0, ...value.map(nodeOf)];
    if (typeof value !== "object" || value === null) return value as Node;
    const names = Object.keys(value);
    const key = JSON.stringify(names);
    const shape = shapeOf.get(key) ?? shapes.push(names);
    shapeOf.set(key, shape);
    return [shape, ...Object.values(value).map(nodeOf)];
  };
  const whole = nodeOf(drawing);

  const uses = new Map<string, number>();
  const count = (node: Node): void => {
    const text = JSON.stringify(node);
    const before = uses.get(text) ?? 0;
    uses.set(text, before + 1);
    if (before === 0 && Array.isArray(node)) node.forEach(count);
  };
  count(whole);

  const shared: Node[] = [];
  const sharedAt = new Map<string, number>();
  const inside = (node: Node): Node =>
    Array.isArray(node)
      ? (node as readonly Node[]).map((one, at) => (at === 0 ? one : once(one)))
      : node;
  const once = (node: Node): Node => {
    const text = JSON.stringify(node);
    if (text.length <= SHORT || (uses.get(text) ?? 0) < 2) return inside(node);
    const at = sharedAt.get(text) ?? shared.push(inside(node));
    sharedAt.set(text, at);
    return [-at];
  };
  const root = once(whole);
  const checksum = checksumOf(JSON.stringify([shapes, shared, root]));
  return [FORMAT, checksum, shapes, shared, root];
}

/**
 * The drawing in an answer, or undefined if it isn't whole and well formed:
 * the form then says that what was typed couldn't be kept. It never throws.
 */
export function unpack(packed: unknown): Drawing | undefined {
  try {
    return read(packed);
  } catch {
    return undefined;
  }
}

/** Reads a packed drawing. Anything wrong with it throws. */
function read(packed: unknown): Drawing | undefined {
  if (!Array.isArray(packed) || packed.length !== 5) return undefined;
  const [format, checksum, shapes, shared, root] = packed as unknown[];
  if (format !== FORMAT || !isNames(shapes) || !Array.isArray(shared))
    return undefined;
  const text = JSON.stringify([shapes, shared, root]);
  if (bytesOf(text) > POST_MAX_BYTES || checksumOf(text) !== checksum)
    return undefined;

  let left = UNPACKED_MAX;
  /** `known`: how many shared values may be used here, so none uses itself. */
  const valueOf = (node: unknown, known: number): unknown => {
    left -= 1 + (typeof node === "string" ? node.length : 0);
    if (left < 0) throw new Error("too big");
    if (!Array.isArray(node)) {
      if (node !== null && !/^(string|number|boolean)$/.test(typeof node))
        throw new Error("no such kind");
      return node;
    }
    if (node.length === 0) return undefined;
    const [kind, ...rest] = node as unknown[];
    if (typeof kind !== "number") throw new Error("no kind");
    if (kind === 0) return rest.map((one) => valueOf(one, known));
    if (kind < 0) {
      const at = -kind - 1;
      if (!(at in shared) || at >= known || rest.length > 0)
        throw new Error("no such value");
      return valueOf(shared[at], at);
    }
    const names = shapes[kind - 1];
    if (names?.length !== rest.length) throw new Error("no such shape");
    return Object.fromEntries(
      names.map((name, at) => [name, valueOf(rest[at], known)]),
    );
  };
  const drawing = valueOf(root, shared.length);
  return isDrawing(drawing) ? drawingOf(drawing) : undefined;
}

/** Whether these are lists of names, with none twice in a list. */
function isNames(value: unknown): value is readonly (readonly string[])[] {
  return (
    Array.isArray(value) &&
    value.every(
      (names) =>
        Array.isArray(names) &&
        names.every((name) => typeof name === "string") &&
        new Set(names).size === names.length,
    )
  );
}

function isDrawing(value: unknown): value is Drawing {
  if (typeof value !== "object" || value === null) return false;
  const { label, errors, elsewhere, opened, tree, jump, view } =
    value as Record<string, unknown>;
  const kind = ((tree ?? view) as { kind?: unknown } | undefined)?.kind;
  return (
    typeof label === "string" &&
    Array.isArray(errors) &&
    Array.isArray(elsewhere) &&
    (opened === undefined || typeof opened === "string") &&
    (tree === undefined
      ? kind === "look" || kind === "action" || kind === "sections"
      : kind === "group" && Array.isArray(jump) && view === undefined)
  );
}

/**
 * An answer for a page with JavaScript off.
 *
 * It carries its drawing only if the next post is sure to fit, with every
 * field filled to its limit: a save must never fail for what it took to draw
 * the form. The drawing goes whole or not at all. First with the version the
 * form was opened from, if there is room for that too, then without.
 *
 * A save that worked needs none: its form opens from the page's new version.
 */
export function withoutScripts(answer: PartState): Posted {
  const short: Posted = { ...postedOf(answer), answered: true };
  if (answer.saved !== undefined) return short;
  const { opened, ...bare } = answer;
  if (opened !== undefined) {
    const full = { ...short, drawing: pack(drawingOf(answer)) };
    const field = { name: OPENED_NAME, value: opened };
    if (fits(postBytes(answer, stateBytes(full), field))) return full;
  }
  const rest = { ...short, drawing: pack(drawingOf(bare)) };
  const { filled } = postBytes(answer, stateBytes(rest));
  return filled <= POST_MAX_BYTES ? rest : short;
}
