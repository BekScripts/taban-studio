/**
 * The site file's JSON Schema, compiled into the shapes the content editor
 * knows how to draw. Pure: the schema is passed in, so the same compiler
 * serves the app and the tests.
 *
 * Each schema shape becomes one kind of node:
 *
 * | Schema shape | Node |
 * | --- | --- |
 * | `string` | `text`: one line up to 120 characters, a few lines up to 300, a paragraph box beyond; the input type from its `pattern` |
 * | `enum`, or an `integer` with ten values or fewer | `choice` |
 * | any other `integer` | `number` |
 * | `boolean` | `boolean` |
 * | a slug-pattern string under a key ending `_id` or `_ids` | `media`: a reference to an item in `media` |
 * | `const` | `fixed`: kept, never shown |
 * | `object` | `object`, its fields in the model's order |
 * | `array` | `list` |
 * | `oneOf` with a `discriminator` | `union`, drawn as the variant the value already has |
 * | `anyOf [X, null]` | `nullable` |
 * | `oneOf [X, Placeholder]` | `fillable`: a value, or "still to fill in" |
 *
 * Anything else is an `UnsupportedShapeError`, so a shape the editor can't
 * draw fails a test instead of being dropped from the form.
 */

/** A JSON value, as the site file holds it. */
export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

/** A JSON object. */
export type JsonObject = Readonly<Record<string, Json>>;

/** How a text field is typed in. */
export type TextInput = "text" | "email" | "tel" | "url" | "time";

/** A string. */
export interface TextNode {
  readonly kind: "text";
  readonly input: TextInput;
  /** 1 for a line, 3 for a few lines, 8 for paragraphs. */
  readonly lines: 1 | 3 | 8;
  readonly minLength: number;
  /** The schema's limit, or the editor's own for a string with none. */
  readonly maxLength: number;
}

/** One of a fixed set of values. */
export interface ChoiceNode {
  readonly kind: "choice";
  readonly options: readonly (string | number)[];
}

/** A whole number with a wide range. */
export interface NumberNode {
  readonly kind: "number";
  readonly minimum: number | undefined;
  readonly maximum: number | undefined;
}

/** Yes or no. */
export interface BooleanNode {
  readonly kind: "boolean";
}

/** The id of an item in the site file's `media`. */
export interface MediaNode {
  readonly kind: "media";
}

/** A value that never changes: a union's discriminator. */
export interface FixedNode {
  readonly kind: "fixed";
  readonly value: Json;
}

/** One property of an object. */
export interface FieldSpec {
  readonly key: string;
  readonly node: SchemaNode;
  readonly required: boolean;
  /** The property's description, shown as the field's hint. */
  readonly description: string | undefined;
}

/** An object, with its properties in the model's order. */
export interface ObjectNode {
  readonly kind: "object";
  /** The model's name, as in `FaqItem`. */
  readonly title: string | undefined;
  readonly fields: readonly FieldSpec[];
}

/** An ordered list. */
export interface ListNode {
  readonly kind: "list";
  readonly item: SchemaNode;
  readonly minItems: number;
  /** The schema's limit, or the editor's own for a list with none. */
  readonly maxItems: number;
}

/** One of several object types, told apart by one property. */
export interface UnionNode {
  readonly kind: "union";
  readonly discriminator: string;
  readonly variants: ReadonlyMap<string, ObjectNode>;
}

/** A value, or null. */
export interface NullableNode {
  readonly kind: "nullable";
  readonly inner: SchemaNode;
}

/** A value, or a placeholder: `{"placeholder": true, "note": "…"}`. */
export interface FillableNode {
  readonly kind: "fillable";
  readonly inner: SchemaNode;
}

/** Every shape the editor can draw. */
export type SchemaNode =
  | TextNode
  | ChoiceNode
  | NumberNode
  | BooleanNode
  | MediaNode
  | FixedNode
  | ObjectNode
  | ListNode
  | UnionNode
  | NullableNode
  | FillableNode;

/** The longest list the editor reads when the schema sets no limit. */
export const LIST_CAP = 100;

/** The longest string the editor reads when the schema sets no limit. */
export const TEXT_CAP = 300;

/** The placeholder's own limit on its note. */
export const NOTE_MAX = 200;

const PLACEHOLDER_REF = "#/$defs/Placeholder";
const DEFS_PREFIX = "#/$defs/";
const SLUG_PATTERN = "^[a-z0-9]+(-[a-z0-9]+)*$";

/**
 * The input type each known pattern is typed with. Every other pattern is
 * typed as plain text; Python checks every pattern either way, and its
 * message says what is wrong.
 */
const INPUT_BY_PATTERN: ReadonlyMap<string, TextInput> = new Map<
  string,
  TextInput
>([
  ["^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", "email"],
  ["^\\+[1-9][0-9]{6,14}$", "tel"],
  ["^([01][0-9]|2[0-3]):[0-5][0-9]$", "time"],
]);

/** A pattern for a link: it starts with `https://`, alone or in a group. */
const LINK_PATTERN = /^\^\(?https:\/\//;

/** The schema has a shape the editor has no field for. */
export class UnsupportedShapeError extends Error {
  constructor(where: string, why: string) {
    super(`${where}: ${why}`);
    this.name = "UnsupportedShapeError";
  }
}

/** The compiled schema: the site file's root object. */
export interface CompiledSchema {
  readonly root: ObjectNode;
}

type Schema = JsonObject;

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function own(schema: Schema, key: string): Json | undefined {
  return Object.hasOwn(schema, key) ? schema[key] : undefined;
}

function text(schema: Schema, key: string): string | undefined {
  const value = own(schema, key);
  return typeof value === "string" ? value : undefined;
}

function count(schema: Schema, key: string): number | undefined {
  const value = own(schema, key);
  return typeof value === "number" ? value : undefined;
}

function schemas(schema: Schema, key: string, where: string): Schema[] {
  const value = own(schema, key);
  if (!Array.isArray(value)) {
    throw new UnsupportedShapeError(where, `${key} is not a list`);
  }
  return (value as readonly Json[]).map((entry) => {
    if (!isObject(entry)) {
      throw new UnsupportedShapeError(where, `${key} holds a non-schema`);
    }
    return entry;
  });
}

/** Whether a property refers to a media item, by the `_id` naming rule. */
export function isMediaKey(key: string): boolean {
  return /_ids?$/.test(key);
}

/** The input type for a string with this pattern. */
export function inputFor(pattern: string | undefined): TextInput {
  if (pattern === undefined) return "text";
  if (LINK_PATTERN.test(pattern)) return "url";
  return INPUT_BY_PATTERN.get(pattern) ?? "text";
}

/** How many lines a plain string gets, from its limit. */
function linesFor(maxLength: number | undefined, input: TextInput): 1 | 3 | 8 {
  if (input !== "text" || maxLength === undefined || maxLength <= 120) return 1;
  return maxLength <= 300 ? 3 : 8;
}

/**
 * Compiles the site file's schema.
 *
 * Raises:
 *   UnsupportedShapeError: a part of the schema has no field kind.
 */
export function compileSchema(schema: JsonObject): CompiledSchema {
  const defsValue = own(schema, "$defs");
  const defs = isObject(defsValue) ? defsValue : {};
  const cache = new Map<string, SchemaNode>();

  const def = (ref: string, where: string): Schema => {
    if (!ref.startsWith(DEFS_PREFIX)) {
      throw new UnsupportedShapeError(where, `unknown reference ${ref}`);
    }
    const name = ref.slice(DEFS_PREFIX.length);
    const found = Object.hasOwn(defs, name) ? defs[name] : undefined;
    if (!isObject(found)) {
      throw new UnsupportedShapeError(where, `missing definition ${name}`);
    }
    return found;
  };

  const compileRef = (ref: string, key: string, where: string): SchemaNode => {
    if (ref === PLACEHOLDER_REF) {
      throw new UnsupportedShapeError(where, "a placeholder on its own");
    }
    // A definition compiles the same wherever it is used, except that a
    // property's key can make a slug a media reference, and definitions are
    // objects, where the key plays no part.
    const cached = cache.get(ref);
    if (cached !== undefined) return cached;
    const node = compile(def(ref, where), key, ref.slice(DEFS_PREFIX.length));
    cache.set(ref, node);
    return node;
  };

  const compile = (schema: Schema, key: string, where: string): SchemaNode => {
    const ref = text(schema, "$ref");
    if (ref !== undefined) return compileRef(ref, key, where);

    if (Object.hasOwn(schema, "const")) {
      return { kind: "fixed", value: schema.const ?? null };
    }

    if (Object.hasOwn(schema, "anyOf")) {
      const options = schemas(schema, "anyOf", where);
      const value = options.filter((option) => text(option, "type") !== "null");
      if (
        options.length !== 2 ||
        value.length !== 1 ||
        value[0] === undefined
      ) {
        throw new UnsupportedShapeError(where, "anyOf other than [X, null]");
      }
      return { kind: "nullable", inner: compile(value[0], key, where) };
    }

    if (Object.hasOwn(schema, "oneOf")) {
      const options = schemas(schema, "oneOf", where);
      const discriminator = own(schema, "discriminator");
      if (isObject(discriminator)) return union(discriminator, where);
      const value = options.filter(
        (option) => text(option, "$ref") !== PLACEHOLDER_REF,
      );
      if (
        options.length !== 2 ||
        value.length !== 1 ||
        value[0] === undefined
      ) {
        throw new UnsupportedShapeError(
          where,
          "oneOf other than [X, Placeholder]",
        );
      }
      return { kind: "fillable", inner: compile(value[0], key, where) };
    }

    const values = own(schema, "enum");
    if (Array.isArray(values)) {
      const options = (values as readonly Json[]).filter(
        (value): value is string | number =>
          typeof value === "string" || typeof value === "number",
      );
      return { kind: "choice", options };
    }

    switch (own(schema, "type")) {
      case "string": {
        const pattern = text(schema, "pattern");
        if (isMediaKey(key) && pattern === SLUG_PATTERN)
          return { kind: "media" };
        const maxLength = count(schema, "maxLength");
        const input = inputFor(pattern);
        return {
          kind: "text",
          input,
          lines: linesFor(maxLength, input),
          minLength: count(schema, "minLength") ?? 0,
          maxLength: maxLength ?? TEXT_CAP,
        };
      }
      case "integer": {
        const minimum = count(schema, "minimum");
        const maximum = count(schema, "maximum");
        if (
          minimum !== undefined &&
          maximum !== undefined &&
          maximum - minimum < 10
        ) {
          const options = Array.from(
            { length: maximum - minimum + 1 },
            (_, offset) => minimum + offset,
          );
          return { kind: "choice", options };
        }
        return { kind: "number", minimum, maximum };
      }
      case "boolean":
        return { kind: "boolean" };
      case "array": {
        const items = own(schema, "items");
        if (!isObject(items)) {
          throw new UnsupportedShapeError(where, "array without items");
        }
        return {
          kind: "list",
          item: compile(items, key, `${where}[]`),
          minItems: count(schema, "minItems") ?? 0,
          maxItems: Math.min(count(schema, "maxItems") ?? LIST_CAP, LIST_CAP),
        };
      }
      case "object":
        return object(schema, where);
      default:
        throw new UnsupportedShapeError(where, "no field kind for this shape");
    }
  };

  const object = (schema: Schema, where: string): ObjectNode => {
    const properties = own(schema, "properties");
    if (!isObject(properties)) {
      throw new UnsupportedShapeError(where, "object without properties");
    }
    const requiredValue = own(schema, "required");
    const required = Array.isArray(requiredValue)
      ? (requiredValue as readonly Json[]).filter(
          (name): name is string => typeof name === "string",
        )
      : [];
    // The exporter sorts properties by name; `required` keeps the model's
    // order. Required fields first, in that order, then the rest by name.
    const keys = [
      ...required.filter((name) => Object.hasOwn(properties, name)),
      ...Object.keys(properties).filter((name) => !required.includes(name)),
    ];
    const fields = keys.map((key): FieldSpec => {
      const property = properties[key];
      if (!isObject(property)) {
        throw new UnsupportedShapeError(`${where}.${key}`, "not a schema");
      }
      return {
        key,
        node: compile(property, key, `${where}.${key}`),
        required: required.includes(key),
        description: text(property, "description"),
      };
    });
    return { kind: "object", title: text(schema, "title"), fields };
  };

  const union = (discriminator: JsonObject, where: string): UnionNode => {
    const property = text(discriminator, "propertyName");
    const mapping = own(discriminator, "mapping");
    if (property === undefined || !isObject(mapping)) {
      throw new UnsupportedShapeError(where, "discriminator without mapping");
    }
    const variants = new Map<string, ObjectNode>();
    for (const [value, ref] of Object.entries(mapping)) {
      if (typeof ref !== "string") {
        throw new UnsupportedShapeError(where, `mapping for ${value}`);
      }
      const node = compileRef(ref, "", `${where}<${value}>`);
      if (node.kind !== "object") {
        throw new UnsupportedShapeError(
          where,
          `variant ${value} not an object`,
        );
      }
      variants.set(value, node);
    }
    return { kind: "union", discriminator: property, variants };
  };

  const root = object(schema, "site file");
  return { root };
}
