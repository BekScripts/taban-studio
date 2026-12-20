# taban-data-access

Persistence for Solise Digitals: database repositories, migrations, and file storage.

## Use

```python
from taban_data_access import StaticTeamDirectory

team = StaticTeamDirectory({user_id: "admin"})
role = await team.role_of(user_id)  # "admin", "member" or None
```

| Implementation | Of | Does |
| --- | --- | --- |
| `StaticTeamDirectory` | `TeamDirectory` | The team as a fixed mapping of Supabase user ids to roles, from the `TEAM_MEMBERS` setting. Task 2.3 adds a database-backed directory beside it. |

Only the app's composition root (`create_app`) constructs these.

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

**Does not belong here:** business rules (those go in `taban-domain`), calls to outside HTTP services (`taban-api-clients`), and workflows that combine several steps (`taban-services`).

**May depend on:** `taban_domain` only. It must not import `taban_api_clients` (an independent sibling), `taban_services`, or the `solise_digitals` app.
