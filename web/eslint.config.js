// @ts-check
import eslint from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  // packages/*/src/generated/ is written by `make contracts`; it is
  // type-checked but not linted, because nobody edits it by hand.
  globalIgnores([
    "mockups/",
    "**/dist/",
    "**/coverage/",
    "packages/*/src/generated/",
  ]),
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // Site file text is only ever escaped by React (ADR 0010).
  {
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message:
            "Never set raw HTML: site file text must go through React's escaping.",
        },
        {
          selector: "Property[key.name='dangerouslySetInnerHTML']",
          message:
            "Never set raw HTML: site file text must go through React's escaping.",
        },
      ],
    },
  },
  // The API is called only through @solise/api-client (ADR 0019): nothing else
  // imports openapi-fetch or the generated API types.
  {
    ignores: ["packages/api-client/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "openapi-fetch",
              message: "Call the API through @solise/api-client.",
            },
          ],
          patterns: [
            {
              group: ["**/api-client/src/**", "@solise/api-client/*"],
              message: "Import from @solise/api-client only.",
            },
          ],
        },
      ],
    },
  },
);
