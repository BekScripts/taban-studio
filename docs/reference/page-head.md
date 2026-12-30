---
type: reference
title: Page head
---

# Page head

What `renderPage` (`@taban/sections`) writes in every page's `<head>` for
search engines and link previews. Every value comes from the site file
unchanged.

## Tags on every page

In preview and publish mode alike, after `<title>` and
`<meta name="description">`:

| Tag | Content |
| --- | --- |
| `<meta property="og:title">` | the page's `seo.title` |
| `<meta property="og:description">` | the page's `seo.description` |
| `<meta property="og:type">` | `website` |
| `<meta property="og:site_name">` | `business.name` |
| `<meta name="twitter:card">` | `summary` |

None of these fields can be a placeholder. React writes them as attributes,
escaped.

## Structured data

Written only when the caller passes `structuredData: true` in the render
context. It is off by default, and nothing passes it yet.

```html
<script type="application/ld+json" data-structured-data="">{…}</script>
```

The block is a data block: its type is not a JavaScript type, so a browser
never runs it, it has no `src`, and it loads nothing. It is the page's one
script besides the hero video script
([ADR 0015](../adr/0015-hero-video-script.md)). Its JSON has every `<`,
`>`, `&`, U+2028 and U+2029 written as a `\uXXXX` escape (`jsonForScript`),
so no site file text can end the element, and `JSON.parse` reads every value
back exactly.

### Type

From `business.kind` only, never from the free-text `trade`
(`SCHEMA_TYPES`). Each is a schema.org `LocalBusiness`.

| `kind` | `@type` |
| --- | --- |
| `trade` | `HomeAndConstructionBusiness` |
| `beauty`, `wellness` | `HealthAndBeautyBusiness` |
| `food` | `FoodEstablishment` |
| `auto` | `AutomotiveBusiness` |
| `retail` | `Store` |
| `home_services`, `fitness`, `health`, `education`, `pet_care`, `other` | `LocalBusiness` |

### Properties

Written in this order. A property is left out when its condition fails;
nothing else is ever written.

| Property | From | Written when |
| --- | --- | --- |
| `@context` | `https://schema.org` | always |
| `@type` | the table above | always |
| `name` | `business.name` | always |
| `telephone` | `business.phone` | it is not a placeholder |
| `openingHoursSpecification` | one `OpeningHoursSpecification` per period of `business.hours`, in file order: `dayOfWeek` (`https://schema.org/Monday` …), `opens`, `closes` | `hours` is not a placeholder and has a period. `hours.note` is never written |
| `address` | a `PostalAddress`: `streetAddress`, `addressLocality`, `addressRegion`, `postalCode` from `street`, `city`, `region`, `postal_code`, and `addressCountry` from `country` when the address has one | `serves` is `at_location` or `both`, and the address is set and not a placeholder. Never for `on_site`, even when the file holds an address |
| `areaServed` | `business.service_areas` as text, in order, placeholders removed | `serves` is `on_site` or `both`, and an area is left |
| `sameAs` | `business.social`: `facebook`, `instagram`, `yelp`, `google_business_profile`, in that order | a link is set |

Never written: `aggregateRating`, `review`, `priceRange`, `makesOffer`,
`hasOfferCatalog`, `foundingDate`, `award`, `employee`, `founder`, `slogan`,
`description`, `url`, `image`, `logo`, `hasMap` and `geo`.

A placeholder is left out in preview and publish mode alike; its note never
reaches the head. In publish mode the page still refuses any placeholder it
shows.

## Not yet written

`<link rel="canonical">`, `og:url`, `og:image` and the structured data's
`url` and `image` need the site's absolute address, and come with task 4.7
(#52).
