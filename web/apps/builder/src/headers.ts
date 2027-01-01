/**
 * The `_headers` file of a preview link's build: response headers a host that
 * reads the file (Netlify) sends with everything in the folder.
 *
 * Neither header keeps anyone out. `X-Robots-Tag` asks search engines not to
 * list the pages, and the images and other files that carry no robots tag.
 * `Referrer-Policy` keeps the preview's address from every site its links
 * lead to, since anyone who has the address can open it.
 */

/** The file's name, at the root of the output folder. */
export const HEADERS_FILE = "_headers";

/** What the file holds. The same for every site, so a rebuild changes nothing. */
export const PREVIEW_LINK_HEADERS = [
  "/*",
  "  X-Robots-Tag: noindex",
  "  Referrer-Policy: no-referrer",
  "",
].join("\n");
