# @taban/sections

The section library and themes: turns one page of a site file into a static
HTML document. Every client site is this package rendering a site file.

```ts
import { renderPage } from "@taban/sections";

const html = await renderPage(site, "", {
  mode: "publish",
  resolveMedia,
  resolveVideo,
  structuredData: true,
  siteUrl: "https://example.com",
});
```

| Entry                          | For                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `@taban/sections`              | everything an app uses: `renderPage`, `renderCatalog`, the fonts, the themes                                                                |
| `@taban/sections/jsx-loader`   | the Node loader an app starts with, because Node can't run `.tsx` files by itself                                                           |
| `@taban/sections/script-check` | **test support only**: `scriptProblems`, the rule for which scripts a page may carry. It reads a parsed page and loads nothing that renders |

To change anything here, follow the `site-section`, `site-theme` or
`site-effect` skill. What the page head holds is in
[Page head](../../../docs/reference/page-head.md).

**Does not:** validate a site file (that is `parse_site_file` in Python),
read or write any file of a site, resolve media, or send a script to the
browser beyond the hero video script
([ADR 0015](../../../docs/adr/0015-hero-video-script.md)).
