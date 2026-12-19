// @ts-check
import eslint from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  // packages/*/src/generated/ is written by `make contracts`; it is
  // type-checked but not linted, because nobody edits it by hand.
  globalIgnores([
    "mockups/",
    "apps/*/.next/",
    "apps/*/next-env.d.ts",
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
  // The API is called only through @solise/api-client (ADR 0019), and the
  // team app reaches that only through @solise/services: nothing else imports
  // openapi-fetch, the generated API types or the client itself.
  {
    ignores: ["packages/api-client/**", "packages/services/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "openapi-fetch",
              message: "Call the API through @solise/api-client.",
            },
            {
              name: "@solise/api-client",
              message: "Screens call the API through @solise/services.",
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
  {
    files: ["packages/services/**"],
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
  // The team app (ADR 0020): only src/lib/session.ts talks to Supabase, and
  // only src/settings.ts reads the environment. Flat config replaces a rule's
  // options rather than merging them, so the API client rules are repeated.
  {
    files: ["apps/studio/**"],
    ignores: ["apps/studio/src/lib/session.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "openapi-fetch",
              message: "Call the API through @solise/api-client.",
            },
            {
              name: "@solise/api-client",
              message: "Screens call the API through @solise/services.",
            },
          ],
          patterns: [
            {
              group: ["**/api-client/src/**", "@solise/api-client/*"],
              message: "Import from @solise/api-client only.",
            },
            {
              group: ["@supabase/*"],
              message: "Only src/lib/session.ts talks to Supabase.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/studio/**"],
    // Tests and scripts start child processes and pass them an environment.
    ignores: [
      "apps/studio/src/settings.ts",
      "apps/studio/**/*.test.ts",
      "apps/studio/scripts/**",
    ],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Read settings through src/settings.ts.",
        },
      ],
    },
  },
);
