---
type: reference
title: Intake
---

# Intake

What the team writes down about a client's business: generation's only
source of facts. The model is `Intake` in `taban_domain.records.intake`; the
decision behind it is [ADR 0025](../adr/0025-intake-model.md).

## Three states

Every fact is in one of three states, and the difference matters: a field
nobody has asked about is not the same as "the business has no website".

| State | JSON | Means | In the form |
| --- | --- | --- | --- |
| known | `{"state": "known", "value": …}` | the team has it | a value typed |
| unknown | `{"state": "unknown"}` | not asked yet, or the client doesn't know | empty |
| not applicable | `{"state": "not_applicable"}` | the business has none | empty, with its "doesn't have one" box ticked |

Only facts a business can lack allow not applicable. A fact left out of an
intake sent to the API is unknown; a stored intake has every state written
out. Lists are plain lists: an empty list means nothing is recorded yet,
never "none".

## Fields

"Site file type" means the type is the site file's own, so a known value is
copied across unchanged.

| Field | Type | States | Site file type | Needed for complete |
| --- | --- | --- | --- | --- |
| `format_version` | `1` | | | always there |
| `business.name` | text, 1–100 | known, unknown | `BusinessName` | known |
| `business.trade` | text, 1–60: "plumber", "nail salon" | known, unknown | `Title` | known |
| `business.kind` | the site file's kinds | known, unknown | `BusinessKind` | known |
| `business.serves` | `at_location`, `on_site`, `both` | known, unknown | `Serves` | known |
| `business.address` | street, city, region, postal code, country | all three | `PostalAddress` | known, when `serves` is `at_location` or `both` |
| `business.service_areas` | list of places, up to 30 | | `PlaceName` | at least one, when `serves` is `on_site` or `both` |
| `contact.phone` | international format | known, unknown | `Phone` | known |
| `contact.lead_email` | the client's own address, where leads go | known, unknown | `Email` | known |
| `contact.booking_url` | `https://` link | all three | `HttpsUrl` | known, when the package is `site_booking` |
| `contact.order_url` | `https://` link | all three | `HttpsUrl` | no |
| `services` | list, up to 40 | | | at least one |
| `services[].name` | text, 1–120 | | `Heading` | |
| `services[].description` | text, up to 300 | | `ShortText` | no |
| `services[].price` | as the business writes it, up to 24 | all three: not applicable is "doesn't publish a price" | `Price` | no |
| `hours` | `periods` (day, opens, closes) and an optional `note` | known, unknown | `OpeningPeriod`, `Note` | known |
| `presence.website` | `http://` or `https://` link | all three | | no |
| `presence.facebook`, `presence.google_business_profile`, `presence.instagram` | `https://` link | all three | `HttpsUrl` | no |
| `presence.other_links` | list of `{label, url}`, up to 10; `url` may be `http://` | | `Label` | no |
| `package` | `launch_page`, `business_site`, `site_booking` | known, unknown | | known |
| `notes` | text, up to 10,000 | | | no |

`presence.website` and `presence.other_links` accept `http://`: they are
material the team and generation read, never links the site publishes. Every
link the site may publish is `https://` only.

## Complete, missing, still to ask

`intake_gaps` works out, on every read, what an intake lacks. It is never
stored, so a change to the rules applies to every intake at once.

- **Missing:** a rule in the last column above fails. The intake is a draft
  until nothing is missing.
- **Still to ask:** any other fact still unknown, including each service's
  price. It doesn't stop the intake being complete.

A save is refused only for a malformed value, never for being incomplete. A
contradiction, such as `serves: at_location` with no public address, is
reported as missing.

## Saving

Every save is a new, immutable version in `intake_versions`, numbered 1, 2,
3… within its client; the client points at its current one. A save names its
base version and is refused with 409 `intake.conflict` if the intake has moved
on. See [API](api.md) and [Database](database.md).

## In the team app

`/clients/{id}/intake/edit` is the form, and `/clients/{id}/intake` the
read-only view, which says "Not known yet" or what the business lacks ("No
website") in words, not only colour.

- **Phone numbers:** spaces, dashes, dots and brackets are dropped. Ten digits
  get `+1`, since Taban Digital's clients are US businesses. Anything else
  must start with `+`. The form then shows the number as saved.
- **Hours:** unknown while every day is blank. Once any day is filled, each
  day needs its times or Closed: a blank day is never taken to be closed.
- **Rows:** a service with no name is dropped, which is how one is removed.
  An other-link row needs both a label and a link.
- **Prefilled:** a first intake starts with the client's name and kind,
  saved only when the team saves. Nothing else is filled in, and the public
  phone and lead email are never copied from the client's contact person.

## For generation

Generation (task 3.1) reads one version with `IntakeService.get_version` and
records which it used.

| Intake | Site file |
| --- | --- |
| known | the value, unchanged |
| unknown, where the site file takes a `Fillable` | a placeholder whose note says what to ask for |
| not applicable | the field left out or null: `booking_url`, `social.facebook` |
| `presence.website`, `other_links`, `notes` | material to read, never copied as fact |

`intake_facts` in `taban_domain` does this mapping with no AI, so no fact
passes through a model. It returns the site file's `Business`, the services
(name, description, and a price, a placeholder or none), every placeholder with
the intake field it stands for, and the unknown facts it left out.

- **Refused** with `MissingFactsError`, listing every gap: an unknown name,
  trade, kind or `serves`; an address that isn't known when customers come to
  the business; no service areas when it goes to them. Every other gap maps, so
  a draft maps too.
- **Placeholders:** an unknown phone, lead email, hours, booking link, ordering
  link or price. The note says what to ask the client for, such as "Ask the
  client for the public phone number". `tagline` and `about` are always
  placeholders: generation writes them.
- **Left out:** an unknown social link, since the site file has no placeholder
  for one, listed in `left_out`. A business that serves `on_site` never
  carries an address into the site file, even a known one: the intake keeps it
  for the team.
- **Never set:** `maps_url` and `social.yelp`. No intake fact is a directions
  link or a Yelp listing; an `other_links` entry labelled "Yelp" is material.

`site_outline` in `taban_domain` takes these facts and plans the site: its
pages, sections and layouts, primary action and looks, with no words. See
[Site profiles and outlines](site-profiles.md).
