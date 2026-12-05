# @solise/site-types

TypeScript types for the Solise Digitals site file. **Generated: never edit
`src/generated/` by hand.**

```ts
import type { SiteFile, Section } from "@solise/site-types";
```

`make contracts` exports the JSON Schema from the Pydantic models in
`solise-domain` to `contracts/site-file.schema.json`, then runs
`scripts/generate.ts` here, which writes:

- `src/generated/site-file.ts`: the types, made by `json-schema-to-typescript`;
- `src/generated/full-example.ts`: `contracts/examples/valid/full.json` as a typed
  constant, so `tsc` proves the sample fits the types.

`make check` fails if either file is stale. To change the site file, follow
the `site-schema-change` skill.

The tests check every sample in `contracts/examples/` against the JSON Schema
with ajv. Rules that span fields (unique ids, media references, the home page,
the booking URL) are Python-only; the test file lists them.

**Does not:** validate a site file at runtime (that is `parse_site_file` in
Python), or hold anything written by hand except `src/index.ts`, the tests and
the generator script.
