# taban-data-access

Persistence for Taban Studio: database repositories, migrations, and file storage.

## Use

```python
from taban_data_access import DatabaseConfig, PostgresStore, create_database_engine

engine = create_database_engine(DatabaseConfig(host, port, name, user, password))
store = PostgresStore(engine)
async with store.transaction() as tx:
    client = await tx.clients.get(client_id)
```

| Implementation | Of | Does |
| --- | --- | --- |
| `PostgresStore` | `Store` | Opens a transaction whose repositories (clients, sites, versions, intakes, assets, builds, publishes, previews, activity, team) all act inside it. Driver errors become domain errors that quote no stored value. |
| `PostgresTeamDirectory` | `TeamDirectory` | Asks the database who is on the team, on every call, with no cache. |
| `LocalMediaFiles` | `MediaFiles` | Copies the files storage keys name out of a folder on this machine, as hard links where it can. Only regular files inside the folder: a key through a link, to a folder, or leading out is refused. |
| `FileBuildLock` | `BuildLock` | One build at a time on this machine, across processes and worktrees: an exclusive `flock` on one file, polled while waiting, released when the block ends or the process dies. |
| `LocalBuildOutputs` | `BuildOutputs` | Builds' work folders (`<root>/work/<id>/`, removed after each build) and kept outputs (`<root>/outputs/<id>/`), with each output's hash, which can be read again before a publish. |

| Function | Does |
| --- | --- |
| `upgrade_to_head(engine, app_role=…)` | Runs every migration not yet applied; the engine connects as the owner role |
| `schema_is_current(engine)` | Whether every migration is applied |
| `app_role_problems(engine)` | Every way the engine's role is more powerful than the API's may be |
| `write_revision(engine, message=…)` | Drafts the next migration from `schema.py` |

The tables are declared in `schema.py` and created by `migrations/`; the
`database-change` skill is the procedure for changing them, and
[Database](../../docs/reference/database.md) describes them. Only the app's
composition root (`create_app`) constructs these.

To depend on this package, add it in two places in the consuming
`pyproject.toml`:

```toml
[project]
dependencies = ["taban-data-access"]

[tool.uv.sources]
taban-data-access = { workspace = true }
```

## Boundaries

**Belongs here:** reading and writing the database and file storage: repository implementations of the protocols in `taban-domain`, migrations, and storage adapters.

**Does not do:** decide anything. Which changes are allowed, and the activity
entry that goes with each, are the services' job; it stores what it is given.

**Does not belong here:** business rules (those go in `taban-domain`), calls to outside HTTP services (`taban-api-clients`), and workflows that combine several steps (`taban-services`).

**May depend on:** `taban_domain` only. It must not import `taban_api_clients` (an independent sibling), `taban_services`, or the `taban_studio` app.
