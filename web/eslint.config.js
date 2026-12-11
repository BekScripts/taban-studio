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
);
