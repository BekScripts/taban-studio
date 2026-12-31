---
type: reference
title: Pre-publish checks
---

# Pre-publish checks

What must be true before a site may be published. A publish build through the
build service that fails any check is **refused** (`status: refused`), with one
reason per problem. A preview build is never refused by these checks: it lists
the same problems as notes, each `code` prefixed `check.`, beside its stand-ins,
so the team sees what will block publishing. Publishing (#48) only ever deploys
a publish build that succeeded.

Only a publish build through the build service is the publish gate. The
builder's command line (`make build-site`) runs the link check alone: see
[Build a static site](../how-to/build-a-site.md).

## The checks

The build service runs the first six on the site file, in this order, before
the builder starts (`publish_problems` in `taban_domain`). If any fails, a
publish build is refused with every problem listed and the builder never runs.
The builder runs the link check on the files it is about to write.

| `code` | Preview note | Where | Refused when | To fix it |
| --- | --- | --- | --- | --- |
| `placeholder` | `check.placeholder` | site file | a field still holds a placeholder | fill in the named field |
| `content.filler` | `check.content.filler` | site file | a text field holds filler text (see below) | write the real text, or reword it if it is meant |
| `media.alt` | `check.media.alt` | site file | alt text is blank, only the file's name or storage key, a camera's file name such as `IMG_1234`, or only one generic word (`image`, `photo`, `picture`, `logo`) | describe what the image shows |
| `intake.missing` | `check.intake.missing` | site file and intake | there is no intake to check against (see below) | fill in, or save again, the client's intake |
| `intake.mismatch` | `check.intake.mismatch` | site file and intake | a contact fact differs from the client's intake (see below) | correct the intake, or change the site to match it |
| `form.no_submission` | `check.form.no_submission` | site file | a page shows a quote form: until form delivery is built (#50) it has nowhere to send | remove the form, or hide it |
| `link.broken` | `check.link.broken` | the build's files | an address on a page leads nowhere a published site may link to (see below) | fix the address, or the section that renders it |

Every reason has a `message` for the team and, where there is one, a
`location` in the site file: `business.phone`, `media[0].alt`,
`pages[2].sections[1]`. Reasons are capped at 500 per build.

## Filler text

Read in every text field of the site file: the business's facts, page titles,
navigation labels and search fields, every section's text, and media alt text
and caption labels. Not read: phone numbers, email addresses, every web
address (`*_url`, social links), storage keys, ids, the theme and fixed choices
such as `type`, `layout` and `kind`, and placeholders (which `placeholder`
reports). Matching ignores case and needs whole words, so "Toddler" is never
"TODO". Each field gives one reason, quoting the first filler in it.

| Pattern | Matches | Does not match |
| --- | --- | --- |
| `lorem ipsum` | "Lorem ipsum dolor" | "Loremark Ipsumville" |
| `TBD` | "Prices TBD" | "Ritbdale Road" |
| `TBA` | "Hours: tba" | "Batbath fittings" |
| `TODO` | "TODO: write the intro" | "Toddler", "Mastodon" |
| `FIXME` | "fixme later" | "Fixmesh drain guards" |
| `XXX` | "Call xxx-xxxx" | "XXXL work boots" |
| `[insert…]` | "[Insert phone here]" | "Insert a new washer" |
| `coming soon` | "Gallery coming soon" | "Spring is coming. Soon after…" |
| `sample text` | "Sample text goes here" | "Sample textures" |
| `your business name` | "Welcome to Your Business Name" | "your business named in the deed" |

A sincere use, such as "New shop coming soon", is refused too: reword it.

## Contact facts and the intake

The client's current intake is the team's verified record of the business. The
service maps it with `intake_facts` ([Intake](intake.md)) and compares the
site's `business` with the result, field by field: the name, the kind, how it
serves customers, the phone, the lead email, the address, the service areas,
the hours, the booking link, the ordering link, and each social link (Facebook,
Instagram, Google Business Profile, Yelp). Each must be exactly the intake's.

- A field whose site value is a placeholder is skipped: `placeholder` reports it.
- A fact the intake doesn't know is a mismatch when the site states one.
- A business that only travels to its customers (`serves: on_site`) may not
  show an address, even one the intake knows.

Each `intake.mismatch` message names the field in plain words, quotes both
values, and says what to change. For example: *the site's phone number is
"+15555550199", but the intake's is "+15555550111". Correct the intake, or
change the site to match it.*

`intake.missing` has no `location`. Its message says which case it is:

| Case | Message says |
| --- | --- |
| The client has no intake yet | fill in the client's intake first |
| The current intake version can't be read | save the intake again, or ask whoever looks after Taban Studio |
| The site's client can't be found | the contact details can't be checked |
| `intake_facts` refuses the intake | every fact it lacks, by name |

The build's stored log starts with `checked against intake version <id>`: the
id of the intake version the site was checked against, never its content.

## Links

Every `href`, `src`, `srcset`, `poster`, CSS `url()` (in `<style>` and `style=`),
and `og:url`, `og:image` and `twitter:image` meta tag on every page is
checked, including inside a frame's `srcdoc`. Nothing is fetched.

| An address that… | Is |
| --- | --- |
| is a path, or an `https:` address on the build's base URL | inside the site: it must lead to a file the build writes (a folder's address to its `index.html`), and its `#fragment` to an `id` on that page |
| is `https:` on any other host | allowed |
| is `tel:` or `mailto:` in an `href` | allowed |
| is `data:` with an `image/` type, in `src`, `srcset`, `poster` or `url()`, in a preview | allowed: a stand-in image |
| is `http:`, protocol-relative (`//…`), empty, any other scheme, or `data:` anywhere else | broken |

One reason covers one address with one problem, however many pages carry it.
Its `location` is the first page that does (in the site file's order), and its
message names every page.

## Privacy

Messages quote the site file and the intake. They are stored with the build's
result and shown to the team only:

- never in a file of the build's output folder (the builder's report is
  written beside it, in the work folder);
- never in the builder's printed output, which only counts broken links;
- never in the API's logs.

## Related

- [Builds](builds.md): modes, statuses and every reason code
- [Build a static site](../how-to/build-a-site.md): the builder's command line
