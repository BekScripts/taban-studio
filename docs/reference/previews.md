---
type: reference
title: Preview links
---

# Preview links

**A preview link is public to anyone who has its address.** There is no
sign-in and no password. The robots meta tag, the `X-Robots-Tag` header and
`robots.txt` ask search engines to stay out: none of them is access control.
Taking a link down stops the host from serving it. It can't recall copies,
screenshots, or the link cards that chat apps keep.

A preview link shows a client one saved version of their site. The version is
built for the link and put on the host as a **draft deploy**, beside the live
site, which never changes. `PreviewService` in `taban-services` makes links and
takes them down, and the API's preview routes start, list, reconcile and
remove them ([API](api.md#previews)). Why it works this way is in
[ADR 0033](../adr/0033-preview-links-as-draft-deploys.md).

**No host is wired in yet.** Every preview route answers 503
`preview.not_configured`, and there is no setting that changes that. The
workflow is tested against a host in memory (`tests/fake_hosting.py`).
[Before a real link is sent](#before-a-real-link-is-sent) lists what has to be
settled first.

## What a link's build holds

It is a [`preview` build](builds.md#modes) with these differences. The team's
own previews have none of them.

| | In a preview link's build |
| --- | --- |
| Banner | "Preview by Taban Digital" on every page |
| Robots meta tag | `noindex, nofollow` on every page |
| `_headers` | `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer` for every path |
| Placeholders | every one reads "Needs: details to be confirmed". The team's own notes never leave the studio |

As in every preview build, `robots.txt` tells all crawlers to stay out and
there is no sitemap. `no-referrer` keeps the address from the sites that the
page's links lead to.

### Known limits

- **A search engine can still list a bare address.** `robots.txt` stops a
  crawler from reading the page, so it never sees the `noindex` either. A link
  that somebody posts in public may appear in search results as an address,
  with no title or text from the page.
- **Videos are copied as they are.** Images are stripped of their metadata; a
  video may still carry the place and the device it was filmed with. This must
  be settled before a real link is sent (#47, #48).
- `_headers` works only on a host that reads the file, and has not been seen
  working on a draft made through Netlify's API.

## States

| `state` | Means |
| --- | --- |
| `pending` | waiting its turn, being built, or being deployed |
| `ready` | the host serves it as a draft, at its own address |
| `failed` | proven not to be served |
| `unknown` | nobody can say |

An `unknown` draft can't change the live site, so it holds up neither a publish
nor the next preview. But a client may have only **3** that are `unknown` and
not removed; a fourth preview is refused until one of them is reconciled or
removed.

## Reasons

| `reason` | `state` | Means |
| --- | --- | --- |
| `build_failed` | `failed` | the build was refused, failed or never finished. The host was not asked for anything |
| `output_missing` | `failed` | the build's output folder is gone. The host was not asked to deploy |
| `output_changed` | `failed` | the output can't be read, or its hash is not the one the build recorded. The host was not asked to deploy |
| `nothing_changed` | `failed` | the host refused it, and the target is certain that nothing changed |
| `host_failed` | `failed` | the host gave up on the deploy |
| `hosting_site_unclear` | `unknown` | creating the client's hosting site may or may not have worked. Nothing was deployed |
| `unclear` | `unknown` | the host failed or refused the request, which may have been carried out |
| `still_working` | `unknown` | the host had not finished |
| `wrong_answer` | `unknown` | the host's answer was about another site or deploy, was not a draft, said it is live, or had no `https` address of its own. Logged as an error |
| `timed_out` | `unknown` | the host took longer than 15 minutes over one request |
| `interrupted` | `unknown` | the API stopped after the build, before the preview ended |
| `internal` | `unknown` | a bug |

A settled preview keeps its reason.

## Starting

| Rule | Refused with |
| --- | --- |
| The version belongs to the site. Any version will do, not only the current one | `site_version.not_found` |
| The client is not archived | `client.archived` |
| No preview of any of the client's sites is `pending` | `preview.in_progress` |
| Fewer than 3 of the client's previews are `unknown` and not removed | `preview.too_many_unknown` |
| The client's hosting site serves this site, or there is none yet | `publish.other_site` |
| No publish or preview that may be creating the client's hosting site is `pending` | `hosting_site.in_progress` |
| None may have created one without anybody knowing | `hosting_site.unclear` |
| Fewer than 20 previews are waiting | `preview.busy` |

The last two rules about the hosting site hold for a publish too. A client has
one hosting site on a host, which their first publish or first preview creates.
`hosting_site.unclear` stays until #48 can look a hosting site up by its name.

## Running

One at a time, in the API process, in a queue of its own. The build still waits
its turn for the machine-wide build lock. The host is asked once; only writing
the result is tried again, after 0.5, 2 and 5 seconds.

| What happens | What the host is asked, in order |
| --- | --- |
| a client's first preview, with no publish before it | `create_site`, `deploy` as a draft |
| a later preview | `deploy` as a draft |
| the build fails | nothing |
| creating the hosting site is unclear | `create_site` |
| a reconcile | `get_deploy` |
| a removal | `get_deploy`, `delete_draft_deploy`, `get_deploy` |
| a list, or anything refused | nothing |

At startup a `pending` preview becomes `failed` if its build never succeeded,
and otherwise `unknown`, `interrupted`.

## Reconciling

A reconcile reads the deploy once, waiting at most 20 seconds, and settles the
preview as `ready` or `failed` if the answer proves it. Otherwise it stays
`unknown`. There is no way to accept an unknown one, because it holds nothing
up. It never deploys or deletes.

## Taking a link down

1. The host is asked about the deploy. Only this hosting site's own draft, not
   live and never published, goes further.
2. It is asked once to delete it, for at most 60 seconds.
3. It is asked about the deploy again. Only the answer that it has no such
   deploy proves the link is gone.

| `removal.state` | `removal.reason` | Means |
| --- | --- | --- |
| `pending` | | not finished |
| `removed` | | the host says it has no such deploy |
| `failed` | `not_removable` | it is not this hosting site's draft, is live, or was published. Nothing was deleted |
| `failed` | `nothing_changed` | the host refused, and the target is certain that nothing changed |
| `unknown` | `host_unavailable` | the host couldn't be asked first, so nothing was deleted |
| `unknown` | `not_seen` | the host has no such deploy, but never showed it either, so it may still appear |
| `unknown` | `still_there` | the host was asked to delete it and still has it |
| `unknown` | `not_confirmed` | the host deleted it, but couldn't be asked whether it is gone |
| `unknown` | `unclear` | the delete may have worked, and the host couldn't be asked whether it is gone |
| `unknown` | `interrupted` | the API stopped halfway |
| `unknown` | `internal` | a bug |

If it isn't `removed`, ask again: each request is a record of its own and
starts from the first step. The link may still open until then, so its address
is still shown. An archived client gets no new links, but the ones they have
can be reconciled and removed.

**"Removed" rests on an assumption**: that a host's "not found" means the deploy
is gone, and not that the API lost access to it. Nothing has proven that for
Netlify.

## What is recorded, returned and logged

Making a link and asking for its removal each write one
[activity](database.md#activity-append-only) entry. The first names the build
too, which gets no entry of its own.

The address is returned only to a signed-in team member, only while the preview
is `ready` and not removed, and always with `Cache-Control: no-store`. The
deploy's id is never returned: on some hosts it is the secret part of the
address.

The log carries the studio's own ids, states, reasons and the type of an error.
It never holds an address, a deploy's id, a hosting site's name, or anything a
host said.

## Before a real link is sent

Aziz decides, after #48, once each of these is settled:

- drafts made through the API really send what `_headers` says;
- deploy ids are random enough that nobody can guess an address;
- what "not found" means, for a deploy that is gone and for lost access;
- a deleted draft's address stops opening, and how soon;
- nothing logs the addresses requested from Netlify, which hold deploy ids;
- making and deleting drafts leaves the live deploy alone;
- what happens to the metadata in videos.
