# contracts

The files the Python and TypeScript sides agree on. Nothing else crosses
between them (ADR 0003).

| Path | What it is | Edited by |
| --- | --- | --- |
| `site-file.schema.json` | The site file's JSON Schema, exported from the Pydantic models in `solise-domain` | **Generated** by `make contracts`. Never edit by hand. |
| `examples/` | Sample site files, valid and invalid, tested on both sides | **Hand-written.** The one hand-written folder here. |

Change the site file by changing the models, then run `make contracts`. The
`site-schema-change` skill has the full procedure. `make check` fails if a
generated file is out of date.

## examples/

- `valid/minimal.json`: the smallest valid site, one page with a hero.
- `valid/full.json`: every section type, every optional field, placeholders
  and a video.
- `invalid/<rule>.json`: one file per validation rule, each breaking only that
  rule. The Python tests map each file to the error it must produce, and fail
  if a file has no entry.

Every sample uses an obviously fictional business, `.example` domains and
555-01xx phone numbers. Never put real client data here.
