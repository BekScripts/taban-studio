---
type: how-to
title: View the section catalog
---

# View the section catalog

See every section type, in both layouts and all three themes, on your
computer or your phone. Use it to judge design changes to the section
library.

## Before you start

Run `make setup` once. The catalog is built from the three
[fixture sites](../reference/fixtures.md), with their generated media.

## Build it

```bash
make catalog
```

This writes `build/catalog/` (ignored by git), replacing what was there.
Run it again after any change to a section, a theme or a fixture.

## Open it on your computer

```bash
uv run python -m http.server 8765 --directory build/catalog
```

Then open `http://localhost:8765/`. Opening `index.html` as a file does not
work: the pages use addresses from the site's root.

## Open it on your phone

The phone and the computer must be on the same Wi-Fi network.

1. Serve the catalog to the network, not only to this computer:

   ```bash
   uv run python -m http.server 8765 --bind 0.0.0.0 --directory build/catalog
   ```

2. Find the computer's address on the network. On a Mac:

   ```bash
   ipconfig getifaddr en0
   ```

   It prints something like `192.168.1.23`. If it prints nothing, try `en1`,
   or look under System Settings, Wi-Fi, Details.

3. On the phone, open `http://<that address>:8765/`, for example
   `http://192.168.1.23:8765/`.

4. If the page does not load, the Mac's firewall may be asking whether to
   allow incoming connections: allow it. Some guest and office networks stop
   devices from reaching each other; a phone hotspot or home Wi-Fi works.

5. Stop the server with Ctrl+C when you are done. While it runs, anyone on
   the same network can open the catalog. It holds only fictional content.

## What is in it

| Page | Shows |
| --- | --- |
| `/` | The ten section types, and the full-page views |
| `/sections/<type>/` | Every layout of that type in every theme, each under a label such as `hero · split · bold`. Links at the top jump to each theme |
| `/pages/<fixture>/<theme>/` | A fixture's whole home page in a theme, to judge how sections sit together |

- On a phone, each section is drawn at the phone's own width, one after
  another.
- On a wide screen, each section is drawn at full width, followed by the
  same section in a 375px frame.
- The catalog's own bars and labels are small monospace text on grey, so
  they are never mistaken for part of a section.
- A label also says which fixture the content came from. A layout the
  fixture does not use itself is that fixture's section switched to the
  other layout.
- A hero is drawn as a page's first section, with the page's main heading.
  Every other section is drawn as a later one.

The catalog has no JavaScript and asks search engines not to index it. It is
not published anywhere.

## Check it for sideways scrolling

```bash
make check-reflow
```

This rebuilds the fixtures and the catalog and opens every page at 320, 375,
414, 768 and 1024px in headless Chrome. It fails if any page is wider than the screen.

## See also

- [Fixture sites](../reference/fixtures.md): where the content comes from.
- [Commands](../reference/commands.md): every `make` target.
