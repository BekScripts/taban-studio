/**
 * Lets Node run this package's `.tsx` files, for the preview script only:
 * `node --import ./scripts/jsx-loader.ts scripts/sections-preview.ts`.
 * Node strips types from `.ts` itself but cannot compile JSX; this compiles
 * `.tsx` with the TypeScript the workspace already has. Vitest and the Astro
 * builder compile JSX themselves and never load it (ADR 0010).
 */
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

import ts from "typescript";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !url.endsWith(".tsx")) {
      return nextLoad(url, context);
    }
    const fileName = fileURLToPath(url);
    const { outputText } = ts.transpileModule(readFileSync(fileName, "utf8"), {
      fileName,
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2023,
        verbatimModuleSyntax: true,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
