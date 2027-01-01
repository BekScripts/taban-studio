# 0033. A preview link is a draft deploy on the client's own hosting site, and it is not private

- Status: Accepted
- Date: 2026-12-31
- Decided in the plan review of task 4.2b (issue #133)

## Context

The team wants to send a client a link to look at before a site goes live. The
roadmap calls these "private preview links". The studio itself is reachable only
from the team's own network (ADR 0023) and clients never sign in, so the page
has to be served by a host.

A host's draft deploys fit: each has an address of its own, and making one
leaves the live site alone. But whoever has the address can open it, and the
host's API can fail without saying whether it did what it was asked (ADR 0030).

This task builds the records, the workflow and the routes against a host in
memory. The real host arrives with #48. Until then the routes answer 503.

## Decision

**We will put each preview link on the client's own hosting site as a draft
deploy of a build made for it, treat its address as public, and say `ready`,
`failed` or `removed` only with proof.**

- **Not private, and said first.** The docs open with it. `noindex`,
  `robots.txt` and `no-referrer` make a link harder to stumble on and are not
  access control.
- **The notes stay with the team.** A placeholder's note is free text written
  for the team. A link's build replaces every one with the same words, in
  Python, before the builder sees the site file, so no later step can leak one.
- **The address is treated as a secret anyway.** It is returned only to a
  member, only while the link works, and never cached. It and the deploy's id,
  which can be the secret part of it, are never logged.
- **An unknown preview holds nothing up.** It can't change the live site, so
  blocking a publish would cost more than it protects. At most 3 per client may
  be unknown and not removed, so drafts nobody can see don't pile up. There is
  nothing to accept, so a reconcile only reads.
- **First publish and first preview share one claim.** Either may create the
  client's only hosting site. Whichever recorded a hosting name first holds the
  claim until the site is recorded or the request is proven to have failed. This
  is the only way previews change publishing: a publish can now be refused with
  `hosting_site.in_progress` or `hosting_site.unclear`.
- **Removing reads, deletes once, and reads again.** The first read makes sure
  that only a draft of this site is deleted. Only the second can prove that it
  is gone.
- **Removal runs inside the request**, not in the queue, so a link sent by
  mistake can be withdrawn while other previews are being built.
- **Five append-only tables**, as for publishes. A removal is a row per request,
  since asking again is a new action by a person.
- **The build belongs to the preview.** It is recorded in the same transaction
  and run by the preview's worker, so no crash can leave one without the other.

## Alternatives considered

- **A password on each link.** It would be real access control. It needs either
  a paid host feature or code running beside every preview, and a client who
  has to be sent a password too. It can be added later for links that need it.
- **Serve previews from the home server.** It would open the server to the
  internet, which ADR 0023 avoids.
- **A hosting site per preview.** It keeps drafts away from the live site, but
  leaves many sites to clean up, each created by a call that can end unclear.
- **Let crawlers in so they can read `noindex`.** A search engine would then
  drop a posted link altogether instead of listing its bare address. It would
  also invite every crawler that ignores `noindex` to read the page.
- **Show the team's notes on the link.** They help the client see what is
  missing, until one says something the client shouldn't read.
- **Trust a successful delete.** One read more is cheap, and it is the
  difference between "asked" and "gone".

## Consequences

- A link that leaks can be opened by anyone until it is removed, and copies
  can't be recalled.
- A posted link may appear in search as a bare address.
- Videos keep their metadata, which can say where they were filmed. This has to
  be settled before a real link is sent.
- `removed` trusts that "not found" means gone. That, and what `_headers` does on
  a draft, are unproven on Netlify: both are on the
  [list](../reference/previews.md#before-a-real-link-is-sent) to settle first.
- A client's second site can't be previewed while the first has their hosting
  site, as with publishing.
- **Migration `0005` can't be undone.** It only adds, so an upgrade keeps every
  row, but going back past it needs the backup taken just before the update, and
  loses whatever was saved since. The steps are in
  [Run it on the home server](../how-to/run-on-the-home-server.md#if-an-update-breaks-something).
