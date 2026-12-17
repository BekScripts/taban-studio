/**
 * Lets Node run this package's `.tsx` files without a build step:
 * `node --import @solise/sections/jsx-loader <script>`. The preview script
 * and the static builder (`@solise/builder`) run under it. Node strips types
 * from `.ts` itself but cannot compile JSX; this compiles `.tsx` with the
 * TypeScript the workspace already has. Vitest compiles JSX itself and never
 * loads it (ADR 0010, ADR 0011).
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
