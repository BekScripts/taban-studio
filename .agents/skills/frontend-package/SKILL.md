---
name: frontend-package
description: Create, structure, rename, or remove a package or app under web/. Covers when to make an app versus a package, the @solise/ naming rule, the files to create, registering it in the pnpm workspace, the src/index.ts public entry point, what belongs in web/mockups/ and what never does, and the generated packages that are never edited by hand. Use whenever the task mentions web/, a front-end package, a Next.js app, the static builder, a pnpm workspace member, a mockup, or a prototype.
---

# Front-end packages and apps

`web/` is one pnpm workspace, separate from the Python side. The two share no
source code; the only things that cross are the generated files in
`contracts/` and the web packages generated from them (ADR 0003).

## Decide first: app, package, or mockup?

| It is… | Make | Lives in |
| --- | --- | --- |
| Something that runs or builds on its own: the team app, the static site builder | an **app** | `web/apps/<name>/` |
| Code that an app or another package imports: sections, themes, front-end services, generated types | a **package** | `web/packages/<name>/` |
| Something to look at, not import: a design sketch, a layout experiment | a **mockup** | `web/mockups/` |

**Nothing is created ahead of need.** An app or package is created by the
roadmap task that first needs it, never speculatively. The destination layout in
`AGENTS.md` is a map, not a to-do list. A second consumer is not required here
as it is for Python packages: a web package exists because the layout names it
and a task needs it.

## Naming

| Form | Rule | Example |
| --- | --- | --- |
| directory | kebab-case | `web/packages/site-types/` |
| package name | `@solise/` + the directory | `"name": "@solise/site-types"` |
| import | identical to the package name | `import { Site } from "@solise/site-types"` |

Apps use the same scope: `web/apps/studio/` is `@solise/studio`. Name a package
for the concern it owns. `utils`, `common`, `shared`, and `helpers` are
not names. The `@solise` scope is never published, so it cannot clash with npm,
and every `package.json` carries `"private": true`.

## Create a package

Write exactly these four files, substituting `NAME` (the directory) and a
one-line description.

`web/packages/NAME/package.json`:

```json
{
  "name": "@solise/NAME",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "typecheck": "tsc --noEmit"
  }
}
```

`web/packages/NAME/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

`web/packages/NAME/src/index.ts` is the public entry point, with a doc comment
saying what the package is for. `web/packages/NAME/src/index.test.ts` holds at
least one Vitest test, importing from `"./index"`.

Then:

```bash
make sync          # installs the new member
make check-web     # lint, format, type check, tests
```

`pnpm-workspace.yaml` already matches `packages/*`, ESLint and Prettier run over
the whole workspace, `make check-web` type-checks every member that has a
`typecheck` script, and Vitest collects `packages/*/src/**/*.test.ts`. A new
package needs no registration beyond its own files.

## Create an app

`pnpm-workspace.yaml` matches `apps/*`, and Vitest collects
`apps/*/src/**/*.test.ts`, so an app needs no registration beyond its own
files. An app has a `typecheck` script, a `src/`, and tests under `src/`. It
may import packages; a package never imports an app.

The first app is `@solise/builder` (task 1.4, ADR 0011), a plain Node
program with no framework. Use it as the template for an app that runs from
the command line:

`web/apps/NAME/package.json`:

```json
{
  "name": "@solise/NAME",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "node --import @solise/sections/jsx-loader src/cli.ts"
  }
}
```

- `src/cli.ts` parses arguments with `node:util`'s `parseArgs`, calls one
  function from the app, prints a stopped run's reason without a stack
  trace, and sets the exit code. It ends with
  `if (import.meta.main) { process.exitCode = await main(…); }`, so tests can
  import `main`.
- `src/index.ts` exports that function and its types, like a package.
- An app that renders sections imports `@solise/sections`, whose `.tsx`
  files Node cannot run by itself: start it with
  `node --import @solise/sections/jsx-loader`. Its `tsconfig.json` then also
  needs `"jsx": "react-jsx"` and the `DOM` libraries, because the type check
  follows the import into those files.
- A root `make` target runs the script with
  `$(WEB) --silent --filter @solise/NAME run build …`, passing paths through
  `$(abspath …)`: pnpm runs the script from the app's folder, not the
  caller's.
- An app that needs something from Python calls a script in `scripts/`
  through `uv run`, as `src/validate.ts` does. It never re-implements a rule
  the Python side owns.

The team app, `@solise/studio` (task 2.2, ADR 0020), is the Next.js app. On
top of the shape above it has:

- `next.config.ts`, and a `tsconfig.json` with the `next` plugin, the `DOM`
  libraries, `next.config.ts` included, and `noPropertyAccessFromIndexSignature`
  off so CSS Module class names read `styles.name`;
- `src/app/` (pages and route handlers), `src/proxy.ts`, `src/settings.ts` (the
  only reader of `process.env`) and `src/instrumentation.ts`;
- scripts that set `NEXT_TELEMETRY_DISABLED=1`, and next dev's managed
  `AGENTS.md` blocks turned off in `next.config.ts`;
- `.next/` and `next-env.d.ts` ignored by git, ESLint and Prettier.

Screens in it follow the `studio-screen` skill, not this one.

## Dependencies

Run every command from inside `web/`, because corepack reads the pnpm version from
`web/package.json`:

```bash
cd web
corepack pnpm --filter @solise/NAME add <dep>          # runtime dep of one member
corepack pnpm --filter @solise/NAME add @solise/other@workspace:*   # another member
corepack pnpm add --save-dev --workspace-root <tool>   # shared dev tooling
```

Never edit `pnpm-lock.yaml` by hand. Vet a new dependency the same way the
`dependency-management` skill describes for Python. pnpm refuses versions
younger than its minimum release age; pick the previous release rather than
adding a `minimumReleaseAgeExclude` entry.

Do not add a framework (React, Next.js, Tailwind) before the task that
needs it. React and Tailwind v4 arrived with `@solise/sections` in task 1.3a;
anything that draws part of a client site is a section, and follows the
`site-section` skill rather than this one.

## Public entry point

`src/index.ts` is the whole contract, exposed through `"exports"`. Re-export
what consumers may use and nothing else; keep it free of logic.

```ts
export { Hero } from "./hero";
export type { HeroProps } from "./hero";
```

Importing a file inside another package (`@solise/sections/src/hero`) is a bug.
Fix the export instead of reaching in.

## Generated packages

`web/packages/site-types` and `web/packages/api-client` are **generated** from
`contracts/` and never edited by hand. A change to the site file or the API is
made in Python, then regenerated (the `site-schema-change` and `api-endpoint`
skills). `make check`, and so the push hook, fails if the generated files are
out of date. Only `src/generated/` is generated; each package's `src/index.ts`,
tests and generator script are written by hand.

The web side calls the API only through `createApiClient` from
`@solise/api-client`. Nothing else imports `openapi-fetch` or the package's
`src/generated/`; ESLint refuses both (ADR 0019).

## Mockups

`web/mockups/` is for design mockups and throwaway prototypes. It is not a
workspace member and is excluded from ESLint, Prettier, the type check, Vitest
and the path filter of the manual CI workflow, so rough work is fine there.

**Belongs:** static HTML, screenshots, exported design files, layout
experiments that inform a section or theme before it is built.

**Never belongs:**

- real client data: names, photos, contact details, reviews. Use obviously
  fictional businesses.
- anything imported by an app or package. A mockup worth keeping is rebuilt
  properly in a package.
- secrets, or anything copied from `.env`.

## Renaming or removing

Change the directory, the `name` in its `package.json`, every
`"@solise/old": "workspace:*"` dependency on it, and every import
(`rg '@solise/old' web --glob '!node_modules'`). Then `make sync` and
`make check-web`. Before removing a package, confirm nothing imports it.

## Checklist

- [ ] The right kind: app, package, or mockup; created because a task needs it
- [ ] Directory kebab-case; name `@solise/<directory>`; `"private": true`
- [ ] `package.json`, `tsconfig.json`, `src/index.ts`, `src/index.test.ts` present
- [ ] Public API only through `src/index.ts` and `"exports"`
- [ ] Dependencies added with pnpm from inside `web/`; lockfile not hand-edited
- [ ] No framework or dependency the task did not ask for
- [ ] Nothing imported from `mockups/`; no real client data anywhere
- [ ] Generated packages untouched by hand
- [ ] `make check-web` passes, and `make check` before pushing
