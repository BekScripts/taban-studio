# solise-data-access

Persistence for Solise Digitals: database repositories, migrations, and file storage.

## Use

```python
from solise_data_access import StaticTeamDirectory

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
dependencies = ["solise-data-access"]

[tool.uv.sources]
solise-data-access = { workspace = true }
```

## Boundaries

**Belongs here:** reading and writing the database and file storage: repository implementations of the protocols in `solise-domain`, migrations, and storage adapters.

**Does not belong here:** business rules (those go in `solise-domain`), calls to outside HTTP services (`solise-api-clients`), and workflows that combine several steps (`solise-services`).

**May depend on:** `solise_domain` only. It must not import `solise_api_clients` (an independent sibling), `solise_services`, or the `solise_digitals` app.
