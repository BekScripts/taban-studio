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
);
