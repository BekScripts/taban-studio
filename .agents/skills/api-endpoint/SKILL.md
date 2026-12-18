---
name: api-endpoint
description: Add or change a route in the Solise Digitals API (src/solise_digitals). Covers where a route goes, the sign-in default and the one public route, request and response models, reaching services through AppState, errors as ApiError with an ErrorCode, unique operation ids, tests with tests/auth_kit.py, and regenerating contracts/openapi.json and @solise/api-client. Use whenever the task mentions an endpoint, a route, an API call, FastAPI, the OpenAPI spec, an error code, or @solise/api-client.
---

# API endpoints

Every route is added the same way. `GET /v1/me` in
`src/solise_digitals/me.py` is the template: read it first. ADR 0018 records
how sign-in works; ADR 0019 records the error shape and the generated client.

## Where a route goes

| The feature has | Put it in |
| --- | --- |
| one or two routes | `src/solise_digitals/<feature>.py`, like `me.py` |
| more than that | `src/solise_digitals/<feature>/routes.py` and `models.py` |

The module holds an `APIRouter` with a `tags=` naming the feature. Mount it in
`create_app` (`app.py`) **under the `v1` router**, never on the app itself:

```python
v1.include_router(me.router)
v1.include_router(clients.router)  # the new one
```

## Sign-in is the default

The `v1` router depends on `current_member`, so every route under it requires
a team member's token without saying so. Do not add the dependency again, and
never mount a router outside `/v1` to make it public.

`/health` is the only public route (`PUBLIC_PATHS` in `app.py`).
`tests/unit/test_routes.py` fails if any other route is reachable without a
token. Making another route public needs an ADR, because it is a change to
ADR 0018, not a route detail.

A handler that needs to know who is calling takes the member as a parameter:

```python
@router.get("/me", summary="…", description="…")
async def get_me(member: CurrentMember) -> Me:
    return Me.from_teammate(member)
```

Nothing does role-based checks yet. When one is needed, it is a dependency
that reads `member.role` and raises an `ApiError`, never a header read in the
handler. **No handler reads `Authorization` or any other header itself.**

## Inputs and outputs

- **Inputs** are typed parameters: path and query values as annotated scalars,
  a body as a pydantic model. FastAPI validates them. Invalid input becomes a
  422 `request.invalid` problem listing each field at fault, by itself.
- **The response** is an API model declared beside the route (`Me`) and built
  from the domain model (`Me.from_teammate`). Never return a domain model
  directly: a change to `solise-domain` must not silently change the API.
- Annotate the return type (`-> Me`). That is what the spec and the client use.
- Give the decorator a `summary=` and a `description=`. Without them, FastAPI
  copies the docstring into the spec, `Args:` and all. The Google-style
  docstring stays, for readers of the code.
- **Operation ids are the handler names** and must be unique across the API.
  `test_operation_ids_are_unique` holds it. Name handlers verb-first and
  specifically: `get_me`, `list_clients`, `create_client`.

## Reaching services

A route never constructs a client, repository or session. `create_app` is the
composition root:

1. It builds the concrete objects (repositories from `solise_data_access`,
   clients from `solise_api_clients`) and the services from `solise_services`
   that use them.
2. It stores them in `AppState` (`state.py`).
3. The route takes the service through a dependency that reads `app_state(request)`.

```python
# state.py: add the service to AppState, and a getter
def client_service(request: Request) -> ClientService:
    return app_state(request).clients


# clients/routes.py
@router.post("/clients", summary="…", description="…", status_code=201)
async def create_client(
    body: NewClient,
    clients: Annotated[ClientService, Depends(client_service)],
    member: CurrentMember,
) -> ClientOut:
    return ClientOut.from_domain(await clients.create(body.to_domain(), by=member.user_id))
```

import-linter enforces the rule: within `solise_digitals`, only `app.py` may
import `solise_data_access` or `solise_api_clients`. A route may import
`solise_services` and `solise_domain`.

## Errors

Raise an `ApiError`; never build an error response:

```python
raise ApiError(ErrorCode.CLIENT_NOT_FOUND, HTTPStatus.NOT_FOUND, "That client does not exist.")
```

- A new kind of failure adds a member to `ErrorCode` in `errors.py`, named
  `<area>.<what>` (`client.not_found`). It reaches the TypeScript union on the
  next `make contracts`.
- `detail` is for a person. Never put a credential, a submitted value, an id
  the caller did not send, or anything internal in it.
- Pass `reason=` for anything finer the log should get.
- Let unexpected exceptions propagate. The middleware logs them with the
  traceback and answers a generic 500 with the request id.
- Every `/v1` route documents 401, 403, 500 and 503 automatically. Document a
  route's own statuses with `responses=` if the route can answer them.

## Logging

`structlog.get_logger(__name__)`, an event name, and context as keyword
arguments. `request_id`, `method`, `path` and (once signed in) `user_id` are
already bound. Never log a token, an email address or a request body (the
`observability` skill).

## Tests

Root suite, `tests/unit/`, using the helpers in `tests/auth_kit.py`:

```python
from auth_kit import FakeKeySource, Issuer, auth_app, bearer

ISSUER = Issuer()


@pytest.mark.unit
def test_returns_the_member() -> None:
    with TestClient(auth_app(FakeKeySource(ISSUER.key_set()))) as client:
        response = client.get("/v1/me", headers=bearer(ISSUER.token()))

    assert response.json()["role"] == "member"
```

Cover:

- the success path;
- each `ApiError` the route raises (assert status, `code` and the
  `application/problem+json` content type);
- a validation failure, if the route takes input.

Pass a fake service through `AppState` rather than mocking internals. The
route guard and the operation-id tests check every new route automatically:
run them, don't copy them.

The guard walks `fastapi.routing.iter_route_contexts`, which is FastAPI
internals (not in `__all__`, no docstring). If a FastAPI upgrade removes or
changes it, rewrite the walk against what FastAPI then offers. **Never delete
the guard.**

## Regenerate the contract and the client

```bash
make contracts      # contracts/openapi.json and web/packages/api-client/src/generated/
make check          # fails until both are regenerated and committed
```

Commit the regenerated files with the route. The web side calls the route
through `createApiClient` from `@solise/api-client`, never `fetch` or
`openapi-fetch` directly (ESLint refuses them).

## Checklist

- [ ] Route module under `src/solise_digitals/`, mounted under `v1` in `app.py`
- [ ] No new public route; no handler reads headers
- [ ] Typed inputs; an API response model built from the domain model
- [ ] `summary=` and `description=` on the decorator; a unique, verb-first handler name
- [ ] Services reached through `AppState`; nothing constructed in the route
- [ ] Failures raised as `ApiError` with an `ErrorCode` member; nothing leaked in `detail`
- [ ] Tests for success, each error and validation; guard and operation-id tests pass
- [ ] `make contracts` run and the regenerated files committed
- [ ] `make check` passes
