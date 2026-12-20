# 0021. Rename the project to Taban Studio, and the package prefix to taban-

- Status: Accepted
- Date: 2026-12-20

## Context

The business that uses this tool is now called Taban Digital, and the tool is
Taban Studio. Aziz decided this on 2026-12-18 (roadmap decision D33). The
GitHub repository is now `BekScripts/taban-studio`.

The old name was used everywhere:

- the repository, the distribution `solise-digitals` and the app's import name
  `solise_digitals`;
- the four Python packages: `solise-domain`, `solise-data-access`,
  `solise-api-clients` and `solise-services` (ADR 0006);
- the web scope, `@solise/*`;
- the team app's cookie, header and setting names;
- the fake accounts the tests sign in with;
- every sentence that names the product or the business.

A name left behind in any one of these keeps the old name alive. Every later
reader then has to ask which name is current.

## Decision

We will replace the old name everywhere in the repository, in one change. No
behaviour changes.

| Was | Becomes |
| --- | --- |
| the tool, "Solise Digitals", and the team app, "Solise Studio" | Taban Studio |
| the business, "Solise" | Taban Digital |
| the repository and distribution `solise-digitals`; the app `solise_digitals` | `taban-studio`; `taban_studio` |
| `solise-domain`, `solise-data-access`, `solise-api-clients`, `solise-services` | `taban-domain`, `taban-data-access`, `taban-api-clients`, `taban-services` |
| the web scope `@solise/*` | `@taban/*` |
| the team app's setting `SOLISE_API_URL` | `TABAN_API_URL` |
| the cookies `__Host-solise-session` and `__Host-solise-refreshed` | `__Host-taban-session` and `__Host-taban-refreshed` |
| the headers `x-solise-path` and `x-solise-access-token` | `x-taban-path` and `x-taban-access-token` |
| the attribute `data-solise-form` on a site's quote form | `data-taban-form` |
| the fake accounts and test hosts on `solise.example` | `taban.example` |

ADR 0006's rule still holds: every Python package carries the project's prefix
in all three name forms, and `make check-name` passes for each. This record
supersedes only its choice of prefix: `taban-` replaces `solise-`. All five new
names were free on PyPI on 2026-12-20.

Accepted ADRs keep their file names and their text, old names included,
because they are history. For the same reason, the roadmap's dated decisions
and its change log keep the old names.

## Alternatives considered

**Rename only what people see:** the copy, the page titles, the repository. It
is cheaper today. But the code and the product would carry two names for good,
and every new package, cookie or test would have to pick one.

**Keep `solise` as an internal prefix that means nothing.** It no longer names
anything. A newcomer would read it as a leftover and rename it bit by bit.

**Drop the prefix, now that it changes anyway.** The bare names are still taken
on PyPI, with the shadowing risk ADR 0006 describes.

**A namespace package** (`taban.domain`). Rejected for the reasons in
ADR 0006: it breaks the three-form naming rule, and it complicates the build
backend and mypy.

**Rename the accepted ADRs too**, file names included. That rewrites history
and breaks every link to the record. An ADR is superseded, never edited.

## Consequences

- One change touches almost every file. The review rests on a word-by-word
  check: the branch must equal `main` with the table above applied, apart from
  the hand edits the pull request lists.
- Anyone signed in to the team app is signed out once, because the session
  cookie has a new name. Nothing is deployed yet, so this affects only local
  development.
- A local `web/apps/studio/.env.local` must rename `SOLISE_API_URL` to
  `TABAN_API_URL`. Until it does, the team app refuses to start and says
  which setting is missing.
- A clone's folder, virtual environment, `node_modules` and git hooks keep the
  old path until the folder is renamed and `make setup` is run again.
- The accepted ADRs, ADR 0006 included, still use the old names: read them
  with the table above. ADR 0020, for example, names the cookie
  `__Host-solise-session`.
- `rg -i solise` still finds the accepted ADRs, the links to their file names
  and the roadmap's dated history. Nothing else may use the old name.
