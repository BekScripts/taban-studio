---
type: reference
title: Site preview
---

# Site preview

How the team app shows a site as it will be published. The decision behind
it is [ADR 0028](../adr/0028-site-preview-frame.md).

## Screens and routes

| Path | Kind | What it does |
| --- | --- | --- |
| `/clients/[clientId]` | page | Lists the client's sites, each a link to its page, and adds a site (**New site's name**). Not shown for an archived client |
| `/sites/[siteId]` | page | The site's preview of its current version, and **Save a version from a site file** |
| `/sites/[siteId]/current` | route handler, GET | `{"versionId": …, "number": …}` of the current version, or nulls before the first save. Read by the live-update widget |
| `/api/sites/[siteId]/frame/[versionId]` | Pages Router API route, GET and HEAD | One page of one version, rendered by `renderPage` in preview mode: the frame's `src` |

The page and width are in the query: `?page=<slug>&width=375|768|1280`. An
unknown width is phone; a page the version doesn't have shows the home page,
and the site page says so. The frame route answers a page it doesn't know
with 404.

## The frame

```html
<iframe src="/api/sites/{siteId}/frame/{versionId}?page=…&width=…"
        sandbox="allow-scripts allow-top-navigation-by-user-activation"
        width="375|768|1280" title="Preview of <page>, <width> width (<n> pixels)">
```

| Width | Shown |
| --- | --- |
| 375 (Phone, the default) | 375px, or the box's width on a narrower screen |
| 768 (Tablet) | 768px; the box scrolls sideways when the screen is narrower, never the page |
| 1280 (Desktop) | 1280px, the same |

The frame is a fixed height (75% of the screen, at least 480px; 70% on
one under 768px wide) and scrolls inside.

### Inside the frame

| What | How |
| --- | --- |
| Placeholders | "Needs: …" badges (preview mode) |
| Images | `standInMedia`: a hatched `data:` SVG at the stored size, "Photo to come · W × H", or "Video to come" for a video's poster, with the image's own `alt` |
| Videos | an empty `data:` source behind a "Video to come" poster |
| Fonts | the theme's own files and `@font-face` rules, as `data:font/woff2;base64,…`; no preload |
| The site's page links | the preview page for that page, `target="_top"` |
| Links within a page | `target="_self"` |
| Every other link | `<base target="_blank">`: refused by the sandbox |
| The quote form | can't be sent: no `allow-forms`, and `form-action 'none'` |
| The hero video script | runs, by its hash |

### Headers of every frame answer

Set by the proxy for the frame's path and by the route itself, from
`applyPreviewHeaders()`:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'none'; script-src 'sha256-…'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-top-navigation-by-user-activation` |
| `Cache-Control` | `no-store` |
| the fixed headers | `Referrer-Policy`, `X-Content-Type-Options`, `X-Robots-Tag`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, as on every team app response |

### Frame route answers

| Status | When |
| --- | --- |
| 200 | the page, rendered |
| 307 to `/login` | no session (the proxy) |
| 401 | the API refuses the token, or the member isn't on the team: "Your session ended: reload the page." |
| 404 | a malformed or unknown site or version, a version of another site, or a page the version doesn't have |
| 405 | any method but GET and HEAD |
| 500 | the page couldn't be rendered |
| 503 | the API couldn't answer |

## Live updates

With JavaScript, the widget on the site page asks `/sites/[siteId]/current`
every 5 seconds while the tab is visible, and as soon as it is visible again.
After a failure it waits twice as long each time, up to 60 seconds. When the
version differs from the one shown, the server draws the page again and the
widget says "Now showing version N." When the session has ended it stops and
says "Live updates stopped: reload the page."

Without JavaScript, the page shows the version it was loaded with, and
**Check for a newer version** reloads it.

## Saving a version from a file

The stopgap until generation and editing save versions themselves. The form
posts a `.json` file of at most 200 KB, an optional note of at most 500
characters, and the version the page shows as its base. The API checks the
file.

| Outcome | Shown |
| --- | --- |
| saved | "Saved as version N." The preview shows it |
| a newer version was saved since the page was loaded | "Not saved: a newer version was saved…"; the page shows the newer one |
| the API refuses the file | "The site file has problems, so it wasn't saved.", with the first 20 problems by place in the file |
| not JSON, or not an object | "This file isn't a site file: it must be JSON." |
| the client is archived | "This site's client is archived: nothing can be saved." |
