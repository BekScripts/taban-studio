# taban-domain

The Taban Studio site file format and business rules, with no I/O.

## Use

```python
import json

from taban_domain import find_placeholders, parse_site_file

site = parse_site_file(json.loads(text))  # raises SiteFileError, listing every problem
for missing in find_placeholders(site):
    print(missing.path, missing.note)  # e.g. pages[0].sections[2].heading
```

`parse_site_file` migrates the data to the current `schema_version`, then
validates it, including the contrast of a primary colour override.

`publish_problems(site, intake)` lists everything that stops a site file from
being published: placeholders, filler text, poor alt text, contact facts that
differ from the client's intake, and quote forms. Each check is listed in
`docs/reference/pre-publish-checks.md`.

`PublishTarget` is the interface a host for client sites implements (`taban-api-clients` has Netlify's), with its results `HostingSite` and `SiteDeploy`, its errors (each a `PublishTargetError`), and `hosting_site_name(slug, suffix)`, which names a client's hosting site. Three
facts are optional, and publishing treats one that isn't given as unknown: `SiteDeploy.live`,
`PublishTargetError.deploy_id` and `PublishTargetError.nothing_changed`.

A `Publish`, its `PublishResult` and its `PublishSettlement` make a `PublishRecord`, which says
where it stands. `judge_deploy` is the one rule for what a host's answer proves.
`docs/reference/publishing.md` lists the states and reasons.

A `Preview`, its `PreviewResult`, its `PreviewSettlement` and its `PreviewRemoval` make a
`PreviewRecord`, whose `address` is set only while the link can be opened. `judge_draft` is the
one rule for what a host's answer proves about it, and `hide_placeholder_notes(site)` swaps the
team's notes for fixed words before a client sees them. See `docs/reference/previews.md`.

Themes live here too: `THEMES` is the catalogue, `resolve_theme(site.theme)`
returns the final tokens with overrides applied, and `check_theme` lists any
contrast pair a theme fails. `docs/reference/themes.md` lists every token, and
ADR 0008 records the design. `site_file_json_schema()` returns the JSON Schema that
`make contracts` exports to `contracts/`. The format is described field by field
in `docs/reference/site-file.md`, and the reasoning in ADR 0007.

So do the business-kind profiles: `PROFILES` says what a site for each kind
of business holds, and `site_outline(intake_facts(intake))` plans one site's
pages, sections and layouts from its facts alone, with no words and no AI.
`site_skeleton(facts)` turns that plan into a complete, valid site file: the
facts copied unchanged, and a placeholder for every piece of writing. It can be
previewed, and never published as it is.
`design_variations(facts)` gives that skeleton in up to three looks from the
profile's own lists, and says why when there are fewer.
`word_slots(site, facts)` lists the places in it the AI may write, and
`apply_words(site, facts, words)` puts words there or refuses them with every
problem found.
`docs/reference/site-profiles.md` describes them all.

`word_request(site, intake)` is what a generator sends to have those slots written:
the instructions, the slots, the few facts it may use and the answer's JSON Schema.
`parse_word_answer(raw, request)` reads the raw answer into words for `apply_words`,
or refuses it without repeating it. `docs/reference/word-request.md` lists what is
sent and what is held back.

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["taban-domain"]

[tool.uv.sources]
taban-domain = { workspace = true }
```

## Boundaries

**Belongs here:** the site file models; rules about clients, sites, versions and publishing that need no I/O; and the interfaces (for example repository protocols) that the outer packages implement.

**Does not belong here:** anything that touches a database, file storage, the network, the clock or the environment. Implementations of the interfaces declared here belong in `taban-data-access` or `taban-api-clients`.

**May depend on:** nothing else in this repo. `taban_domain` is the innermost layer; every other package may import it, and it imports none of them.
