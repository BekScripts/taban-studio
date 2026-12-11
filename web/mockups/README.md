# mockups

Design mockups and throwaway prototypes for Solise Digitals: static HTML,
screenshots, exported design files, quick experiments with a section layout.

Nothing here ships. This directory is not a workspace member, and it is
excluded from ESLint, Prettier, the type check, Vitest and the manual CI
workflow's path filters, so it may hold rough or incomplete work.

**Belongs here:** visual explorations, layout sketches, prototypes that inform a
section or theme before it is built in `packages/`.

**Never belongs here:**

- real client data — names, photos, contact details, reviews. Use obviously
  fictional businesses.
- code that anything imports. Once a mockup is worth keeping, rebuild it
  properly in a package; never import from `mockups/`.
- secrets, API keys, or anything copied from `.env`.

See the `frontend-package` skill for the rules.
