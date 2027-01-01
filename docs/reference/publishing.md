---
type: reference
title: Publishing
---

# Publishing

A publish makes a version's finished publish [build](builds.md) live on a
host. A rollback makes an earlier publish live again. `PublishService` in
`taban-services` runs both, and the API's publish routes start, list and
reconcile them ([API](api.md#publishes)). Why it works this way is in
[ADR 0030](../adr/0030-publishing-records-and-reconcile.md).

**No host is wired in yet.** Every publish route answers 503
`publish.not_configured`, and there is no setting that changes that. Netlify
arrives with #48. The workflow is tested against a host in memory
(`tests/fake_hosting.py`).

## States

| `state` | Means | Holds up the client's next publish |
| --- | --- | --- |
| `pending` | waiting its turn, or running | yes |
| `ready` | the host said it is live | no |
| `failed` | proven not to be live | no |
| `unknown` | nobody can say | until it is settled |

A publish has at most three records: what was asked for, how it ended, and how
an `unknown` ending was settled. Each is written once.

## Reasons

| `reason` | `state` | Means |
| --- | --- | --- |
| `nothing_changed` | `failed` | the host refused it, and the target is certain that nothing changed |
| `host_failed` | `failed` | the host gave up on the deploy |
| `output_missing` | `failed` | the build's output folder is gone. The host was not asked to deploy |
| `output_changed` | `failed` | the output can't be read, or its hash is not the one the build recorded. The host was not asked to deploy |
| `hosting_site_unclear` | `unknown` | creating the client's hosting site may or may not have worked. Nothing was deployed |
| `unclear` | `unknown` | the host failed or refused the request, which may have been carried out |
| `still_working` | `unknown` | the host had not finished |
| `not_confirmed` | `unknown` | the deploy is ready, but the host didn't confirm that it is live |
| `wrong_answer` | `unknown` | the host's answer was about another site or deploy, was a draft, or contradicted itself |
| `timed_out` | `unknown` | the host took longer than 15 minutes over one request |
| `interrupted` | `unknown` | the API stopped before the publish ended |
| `internal` | `unknown` | a bug |

A settled publish keeps its reason.

## What counts as live

The host's answer must be about this client's hosting site and this deploy,
not a draft, and `ready`.

| The host says the deploy is live | A publish is | A rollback is |
| --- | --- | --- |
| yes | `ready` | `ready` |
| nothing about it | `ready` | `unknown` |
| no | `unknown` | `unknown` |

The rule is the same for the answer to the request and for a reconcile.

## Starting

| Rule | Refused with |
| --- | --- |
| The version belongs to the site | `site_version.not_found` |
| The client is not archived | `client.archived` |
| No publish or rollback of any of the client's sites is `pending` | `publish.in_progress` |
| None is `unknown` and not settled | `publish.unresolved` |
| The client's hosting site serves this site, or there is none yet | `publish.other_site` |
| The version has a succeeded build in `publish` mode, and its newest one's output is still kept | `publish.build_needed` |
| A rollback goes to an earlier publish of the same site that is `ready` and is not its newest | `publish.not_found`, `publish.cannot_restore` |
| No [preview](previews.md) that may be creating the client's hosting site is `pending` | `hosting_site.in_progress` |
| None may have created one without anybody knowing | `hosting_site.unclear` |
| Fewer than 20 publishes are waiting | `publish.busy` |

A rollback needs no build output: the host still has the deploy.

A client's first publish or first preview creates their hosting site. Its name is made from the
client's name and eight random characters, and is recorded before the host is
asked.

## Running

One at a time, in the API process. The host is asked once. Writing the result
is tried again after 0.5, 2 and 5 seconds if the database can't be reached.
If it still can't be written, the deploy's id is logged and the publish stays
`pending`.

At startup every `pending` publish becomes `unknown`, `interrupted`.

A build's output is kept while it has a publish that isn't proven to have
failed: see [Outputs](builds.md#outputs).

## Reconciling

A reconcile asks the host about the deploy, waiting at most 20 seconds. It never
deploys or restores anything.

| The publish or the host's answer | Without `accept_unknown` | With `accept_unknown: true` |
| --- | --- | --- |
| already `ready`, `failed` or settled | returned as it is; the host isn't asked | the same |
| `pending` | 409 `publish.in_progress` | the same |
| proves it is live, or failed | settled as `ready` or `failed` | the same |
| the host is still working | stays `unknown` | 409 `publish.still_working` |
| the host can't be asked | 503 `publish.host_unavailable` | the same |
| may have created a hosting site whose id isn't known | stays `unknown` | 409 `publish.hosting_site_unclear` |
| proves nothing, the host has no such deploy, or its id isn't known | stays `unknown` | settled as `accepted` |

An accepted publish still shows as `unknown`, with who accepted it and when.
Accepting deploys nothing: the next publish is a new one, started by a person.

A publish that may have created a hosting site can't be settled until #48 can
look one up by name.

## What is recorded and logged

Starting a publish, starting a rollback, and accepting an unknown one each
write one [activity](database.md#activity-append-only) entry. What the host
settles writes none: `settlement` holds who asked and when.

The log carries ids, states, reasons and the type of an error. A host's
messages are never logged, stored or returned, and a hosting site's address is
stored only in `hosting_sites`.
