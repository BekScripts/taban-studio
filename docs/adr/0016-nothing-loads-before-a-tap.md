# 0016. Client pages load nothing from another host until the visitor taps

- Status: Accepted
- Date: 2026-12-18

## Context

A client site is static HTML, CSS, its own fonts and its own media (ADR
0010). Task 1.9 kept YouTube and Vimeo out of the page: a provider video is
a local poster and a plain link. One place still reached out by itself: the
booking section's `embed` layout framed the booking provider's page with
`<iframe src>` and `loading="lazy"`, so the provider's page, with its
scripts and cookies, loaded as soon as the visitor scrolled near it.

Task 1.10 asked for a way to show the calendar only when the visitor asks
for it, without script.

Two script-free ways were measured in Chrome 159:

- **A frame inside a closed `<details>`.** A frame with `src` loads when it
  is put in the document, rendered or not: in the test an ordinary frame in a
  closed `<details>` loaded at once. A `loading="lazy"` one waited, but only
  because of each browser's lazy-loading heuristics, and the HTML standard
  turns lazy loading off when scripting is disabled, so it would load at
  once in exactly the browsers most careful about privacy. Not reliable.
- **A frame with no `src`, holding a panel.** The frame's `srcdoc` is a small
  document with a button, "Show the booking calendar", that is a plain link
  to the booking page with `target="_self"`. A frame with no `src` asks no
  server for anything, and a link navigates only when it is followed: both
  are basic HTML, the same in every browser.

## Decision

**A client page asks no other host for anything until the visitor taps.**
Its own files, fonts and media load as usual; anything from another host
loads only as the result of a tap: a link the visitor follows.

The booking `embed` is a frame at least 600px tall with no `src`. Its
`srcdoc` is a panel, in the section's other tone and the theme's colours,
saying which host the calendar comes from, with the primary button "Show the
booking calendar". Following the button loads the booking page into the same
frame, at the same size. Under the frame, always, is "Open booking in a new
tab". The frame is not sandboxed, as before: a booking page needs its own
scripts once the visitor has asked for it.

Videos on YouTube, Vimeo, Instagram and TikTok stay a local poster and a
plain link, opening the provider in a new tab (ADR 0015's task, extended in
1.10).

## How it is checked

- `make check-reflow` records every request each page makes, at every width
  and in every pass, and fails on any request to a host other than the
  site's own. There is no exception, not even for the booking embed.
- On every page with a booking frame, it scrolls the frame into view, waits,
  confirms nothing was asked of the booking host, taps the panel's button in
  the frame, and confirms the frame then asks for the booking page; and that
  the new-tab link is on the page throughout.
- The section and builder tests check the frame has no `src`, that its
  panel holds exactly one link (the booking page, `target="_self"`) and
  nothing that loads, and that the booking address is escaped.

## Consequences

- Visiting a page tells no booking provider, video platform or font service
  anything. The first contact with any of them is the visitor's own tap.
- A booking calendar takes one more tap than before. The panel says why.
- The panel is a separate document, so it carries a copy of the theme's
  properties and font rules (a few kilobytes, inline, only on pages with an
  embed). When hosting adds a Content-Security-Policy (task 4.3), its inline
  `<style>` falls under the same rule as the page's own.
- A new kind of embed (a map, a review widget, a player) must follow the same
  pattern, or be a link.
