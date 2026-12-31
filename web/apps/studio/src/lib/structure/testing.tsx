/**
 * For the structure controls' tests only: a structure part's form as HTML,
 * and posted as a browser would post it, reusing the content editor's
 * fixtures and `post`.
 */
import { renderToStaticMarkup } from "react-dom/server";

import { StructureForm } from "../../components/structure/structure-form.tsx";
import type { JsonObject } from "../site-editor/schema.ts";

import type { StructurePart, StructureState } from "./state.ts";
import { openStructure, structurePartFor } from "./state.ts";

/** An id for a version, as the form posts it back. */
export const VERSION = "8f0c1e2a-3b4d-4c5e-8f6a-7b8c9d0e1f2a";

/** A structure part of a site, by key. */
export function structurePart(site: JsonObject, key: string): StructurePart {
  const found = structurePartFor(site, key);
  if (found === undefined) throw new Error(`no part ${key}`);
  return found;
}

/** A structure form as HTML, from a state or as the version holds it. */
export function structureHtml(
  site: JsonObject,
  key: string,
  state?: StructureState,
): string {
  return renderToStaticMarkup(
    <StructureForm
      action={() =>
        Promise.resolve(
          state ?? openStructure(site, structurePart(site, key), VERSION),
        )
      }
      initial={state ?? openStructure(site, structurePart(site, key), VERSION)}
      siteId="0b6a2f1e-9c3d-4e5f-8a7b-6c5d4e3f2a1b"
      newestHref="/sites/x"
      actionHref="/sites/x?part=action"
    />,
  );
}
