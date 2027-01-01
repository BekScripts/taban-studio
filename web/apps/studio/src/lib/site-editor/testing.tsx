/**
 * For the content editor's tests only: the fixture and sample sites, the
 * compiled schema, and a part's form posted as a browser would post it.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { Field } from "../../components/site-editor/controls.tsx";

import type { Draft } from "./draft.ts";
import { formFor, openDraft } from "./editor.ts";
import type { Part } from "./parts.ts";
import { findPart, partsOf } from "./parts.ts";
import type { CompiledSchema, Json, JsonObject } from "./schema.ts";
import { compileSchema } from "./schema.ts";

// Not `new URL(…, import.meta.url)`: Vitest rewrites that in a jsdom test.
const root = join(import.meta.dirname, "../../../../../..");

function json(path: string): JsonObject {
  return JSON.parse(readFileSync(join(root, path), "utf8")) as JsonObject;
}

/** The site file schema, as `contracts/` holds it. */
export const SCHEMA = json("contracts/site-file.schema.json");

/** The schema, compiled. */
export const COMPILED: CompiledSchema = compileSchema(SCHEMA);

/** Every fixture site and every valid sample, by name. */
export const SITES: readonly (readonly [string, JsonObject])[] = [
  ...readdirSync(join(root, "fixtures/sites")).map(
    (name) => [name, json(`fixtures/sites/${name}/site.json`)] as const,
  ),
  ...readdirSync(join(root, "contracts/examples/valid")).map(
    (name) =>
      [`examples/${name}`, json(`contracts/examples/valid/${name}`)] as const,
  ),
];

/** A site by name. */
export function site(name: string): JsonObject {
  const found = SITES.find(([key]) => key === name)?.[1];
  if (found === undefined) throw new Error(`no site ${name}`);
  return structuredClone(found);
}

/** The part of `oversized()` whose form is too big to carry its version. */
export const OVERSIZED_PART = "page:menu";

/**
 * A valid site with a price list far longer than any fixture's, whose form
 * could be filled past what a server action takes (`lib/post-size.ts`).
 */
export function oversized(): JsonObject {
  const file = site("quillfeather-kitchen");
  const longer = (value: Json): Json => {
    if (Array.isArray(value)) return (value as readonly Json[]).map(longer);
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
      Object.entries(value as JsonObject).map(([key, entry]) => [
        key,
        key === "groups"
          ? (entry as readonly JsonObject[]).map((group) => ({
              ...group,
              items: Array.from({ length: 20 }, (_, index) => ({
                name: `Dish ${String(index + 1)}`,
                description: "A fictional dish.",
                price: "$9",
              })),
            }))
          : longer(entry),
      ]),
    );
  };
  return longer(file) as JsonObject;
}

/** A part of a site, by key. */
export function part(siteFile: JsonObject, key: string): Part {
  const found = findPart(partsOf(COMPILED, siteFile), key);
  if (found === undefined) throw new Error(`no part ${key}`);
  return found;
}

/** A part's form as HTML. */
export function html(siteFile: JsonObject, which: Part, draft?: Draft): string {
  const { tree } = formFor(
    which,
    siteFile,
    draft ?? openDraft(siteFile, which),
  );
  return renderToStaticMarkup(
    <form>
      <Field control={tree} />
    </form>,
  );
}

/** The form in a page, to look things up in. */
export function dom(markup: string): Document {
  return new JSDOM(markup).window.document;
}

/**
 * A form posted as a browser posts it: every control's value as drawn, with
 * `fill` typed over it, unticked boxes left out, and newlines sent as
 * `\r\n`. A box is ticked by filling it with `"on"`, and a radio group
 * posts its checked button, or the value filled in for its name. A name in `fill` the
 * form doesn't have is sent too, as a hand-made post would.
 */
export function post(
  markup: string,
  fill: Readonly<Record<string, string>> = {},
): FormData {
  const document = dom(markup);
  const body = new FormData();
  const window = document.defaultView;
  if (window === null) throw new Error("no window");
  const seen = new Set<string>();
  const radios = new Set<string>();
  for (const control of document.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input[name], select[name], textarea[name]")) {
    seen.add(control.name);
    const filled = Object.hasOwn(fill, control.name)
      ? fill[control.name]
      : undefined;
    if (
      control instanceof window.HTMLInputElement &&
      control.type === "checkbox"
    ) {
      if (filled === "on" || (filled === undefined && control.checked)) {
        body.append(control.name, "on");
      }
      continue;
    }
    // A radio group posts its checked button's value, or what `fill` chose.
    if (
      control instanceof window.HTMLInputElement &&
      control.type === "radio"
    ) {
      if (filled === undefined ? control.checked : !radios.has(control.name)) {
        body.append(control.name, filled ?? control.value);
        radios.add(control.name);
      }
      continue;
    }
    body.append(
      control.name,
      (filled ?? control.value).replaceAll(/\r?\n/g, "\r\n"),
    );
  }
  for (const [name, value] of Object.entries(fill)) {
    if (!seen.has(name)) body.append(name, value);
  }
  return body;
}
