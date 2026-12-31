---
type: reference
title: Page head
---

# Page head

What `renderPage` (`@taban/sections`) writes in every page's `<head>` for
search engines and link previews. Every value comes from the site file
unchanged, except the site's own address, which the caller gives.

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

## The site's address

Written only when the caller passes `siteUrl` in the render context. A
publish build passes its `--base-url`. Nothing else does: a preview build, a
preview link and the team app's preview frame carry none of these.

| Tag | Content | Where |
| --- | --- | --- |
| `<link rel="canonical">` | the page's address: `siteUrl` and the page's path, as `sitemap.xml` lists it (`https://example.com/`, `https://example.com/contact/`) | right after `<meta name="description">` |
| `<meta property="og:url">` | the same address | right after `og:site_name` |
| `<meta property="og:image">` | the address of the image the page's `seo.image_id` names, as the media resolver gives it: in a build, the widest WebP file written for it | right after `og:url` |

The structured data also gains its `url` (below).

- Without an `image_id` there is no `og:image`. No picture is ever taken
  from the page's sections instead.
- `twitter:card` stays `summary`.

`renderPage` throws, before it renders anything, when `siteUrl`:

- is set with `mode: "preview"`, `previewLink` and `frame` included;
- is not exactly an `https://` origin, with or without one closing `/`. A
  path, a query, a fragment, a user name or password and any other scheme are
  refused, and so is any form a URL parser would tidy: a bare `?` or `#`, a
  space, a capital letter, `:443`, or an international name not written in
  its `xn--` form. The message never repeats the address.

It also throws when the image's address is not on that origin, naming the
media id.

## Structured data

Written only when the caller passes `structuredData: true` in the render
context, as a publish build does. It is off by default, and a preview never
passes it.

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

On every page of a publish build, the tests allow exactly this block, in the
head, and the hero video script where there is a background video
(`scriptProblems` in `@taban/sections/script-check`). A second block, or any
other script, fails.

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
| `url` | the home page's address, on every page | the caller passes `siteUrl` |
| `telephone` | `business.phone` | it is not a placeholder |
| `openingHoursSpecification` | one `OpeningHoursSpecification` per period of `business.hours`, in file order: `dayOfWeek` (`https://schema.org/Monday` …), `opens`, `closes` | `hours` is not a placeholder and has a period. `hours.note` is never written |
| `address` | a `PostalAddress`: `streetAddress`, `addressLocality`, `addressRegion`, `postalCode` from `street`, `city`, `region`, `postal_code`, and `addressCountry` from `country` when the address has one | `serves` is `at_location` or `both`, and the address is set and not a placeholder. Never for `on_site`, even when the file holds an address |
| `areaServed` | `business.service_areas` as text, in order, placeholders removed | `serves` is `on_site` or `both`, and an area is left |
| `sameAs` | `business.social`: `facebook`, `instagram`, `yelp`, `google_business_profile`, in that order | a link is set |

Never written: `aggregateRating`, `review`, `priceRange`, `makesOffer`,
`hasOfferCatalog`, `foundingDate`, `award`, `employee`, `founder`, `slogan`,
`description`, `image`, `logo`, `hasMap` and `geo`.

A placeholder is left out in preview and publish mode alike; its note never
reaches the head. In publish mode the page still refuses any placeholder it
shows.

## Preview links

Written only when the caller passes `previewLink: true` in the render
context, for a page shared on a preview link. It is off by default, and
nothing passes it yet: preview-link builds will (#47). The team app's
preview frame never does.

`renderPage` throws when `previewLink` is set with `mode: "publish"`, before
it renders anything: a published page never carries either of these.

In the head, once, right after `<meta name="description">`:

```html
<meta name="robots" content="noindex, nofollow">
```

At the start of the body, before the skip link and the header, a banner:

```html
<aside aria-label="Preview notice" data-preview-banner="" class="bg-primary text-on-primary">
  <p class="mx-auto max-w-content px-4 py-2 text-center text-small">Preview by Taban Digital</p>
</aside>
```

| Property | Value |
| --- | --- |
| Text | exactly "Preview by Taban Digital": nothing from the site file |
| Element | a top-level `<aside>` (a complementary landmark), named "Preview notice". No live region, so a screen reader reads it once, in place |
| Focus | nothing in it is focusable; the skip link stays the first stop |
| Colours | `on_primary` on `primary`, a pair every theme and accepted colour override passes |
| Position | normal flow, `position: static`: it scrolls away, and never covers the header, the sticky header or the action bar |

Without the option, no page has a robots meta tag or the banner, and every
page is byte for byte what it was. With it, the page's CSS also holds the
rules for any of the banner's classes the page did not already use.
`make check-reflow` opens every fixture page in every theme with the option
on in headless Chrome, at 320 and 375px, and fails if a page scrolls
sideways or the banner overflows, leaves normal flow or overlaps the header.
The builder's `robots.txt` is unchanged.
