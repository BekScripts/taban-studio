# taban-services

Taban Studio use cases that combine the domain, persistence, and outside clients.

## Use

```python
from taban_services import ClientService, SiteService

sites = SiteService(store)  # any taban_domain.Store
version = await sites.save_version(
    site_id, base_version_id=current_id, site_file=data, note=None, by=member_id
)
```

| Service | Does |
| --- | --- |
| `ClientService` | Adds, reads, lists and archives clients, and lists their activity |
| `SiteService` | Adds sites; saves a site file as a new version (read with `parse_site_file` first, refused if its base is stale); reads sites and versions, migrating older files in memory |
| `BuildService` | Starts a build of a saved version (recorded with its activity entry, then queued); runs queued builds one at a time under the machine-wide build lock, refusing a publish build with placeholders before the builder starts; records every ending; marks builds a stopped process left as interrupted; deletes outputs no longer kept. It depends on the `SiteBuilder`, `MediaFiles`, `BuildOutputs` and `BuildLock` protocols, and logs nothing: the app's worker does |
| `PublishService` | Starts a publish of a version's newest publish build, or a rollback to an earlier publish (recorded with its activity entry, then queued), one unsettled one per client; asks the host once and records how it ended, `unknown` unless the answer proves it; reconciles unknown ones; marks those a stopped process left as interrupted. It depends on the `PublishTarget` and `BuildOutputs` protocols, and logs nothing: the app's worker does |
| `PreviewService` | Makes a preview link: builds a version for a client and puts it on the host as a draft, never touching the live site; reconciles unknown ones by reading; takes a link down by reading, deleting once and reading again. At most one pending and three unknown per client. Shares the client's hosting site with `PublishService` (`hosting.py`), so that the two never create one each. It logs nothing: the app's worker does |
| `TeamService` | Adds and removes team members, for the command line |

`SiteGenerator` is the interface for anything that makes a site from an intake.
`evaluate` runs one over a set of intakes and scores each site with ten checks.
The three generators here work offline: `SkeletonGenerator` writes no words,
`CannedWordsGenerator` uses words written by hand, and `ReplayGenerator` reads raw
answers written in advance, the whole way a model's would go. See
[Generator evaluation](../../docs/reference/evaluation.md).

Each change and its one activity entry are written in the same transaction.
The services depend on the protocols in `taban-domain` only; the app passes in
the PostgreSQL implementations.

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["taban-services"]

[tool.uv.sources]
taban-services = { workspace = true }
```

## Boundaries

**Belongs here:** use cases that combine the other packages, such as generating a site, processing an upload, and publishing.

**Does not belong here:** HTTP routes, authentication and wiring (those go in the `taban_studio` app), raw database or HTTP code (push it down into `taban-data-access` or `taban-api-clients`), and rules that need no I/O (`taban-domain`).

**May depend on:** `taban_data_access`, `taban_api_clients` and `taban_domain`. It must not import the `taban_studio` app; only the app sits above it.
