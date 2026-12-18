# 0015. A background video's pause button: the one script a site may carry

- Status: Accepted
- Date: 2026-12-18
- Decision: D26, Option A, chosen by Aziz in the task 1.9 plan review

## Context

Every client site has been static HTML with no JavaScript (ADR 0010).
Interaction is HTML and CSS only: `<details>` for menus and FAQs, scroll
snap for a carousel.

Task 1.9 lets a `cover` hero show a video behind its headline: a few seconds
of a dining room or a workshop, muted and looping. A video that plays by
itself for more than five seconds must have a way to pause it (WCAG 2.2.2,
Pause, Stop, Hide). A page can only pause a video with script.

Two options were planned in full:

- **A.** Allow one small, self-hosted script, only on pages whose hero has a
  background video, that does one thing: plays the video after the page has
  loaded, and gives it a visible pause and play button.
- **B.** Stay script-free. A hero video never plays by itself; the hero shows
  its poster, and a "Play the video" disclosure opens a native player.

## Decision

Option A. A site may carry exactly one script: the hero video script in
`@solise/sections` (`src/hero-video-script.ts`), and only on a page whose
first visible section is a `cover` hero whose media is a video with a poster.

The script must keep these rules. Tests hold it to each of them.

| Rule | How it is kept | Checked by |
| --- | --- | --- |
| Under 1 KB | It is a constant string of about 720 bytes | vitest: the inlined script is under 1,024 bytes |
| Inline, and nothing from the site file in it | `renderPage` fills an empty `<script data-hero-video>` slot with the constant, as it fills the theme's `<style>` | vitest: the page's script is exactly the constant, with no `src` |
| Only on pages with a background video | The document writes the slot only when `backgroundVideo(site, page)` finds one | vitest: every other page of every sample and fixture has no script |
| Loads the video only after the page has loaded | It waits for `window` `load` (the poster, fonts and headline come first), then calls `play()`; the video has `preload="none"` and no `autoplay` | Lighthouse: the poster is the LCP element and the video is requested after it; real browser: the video plays after load |
| Never for reduced motion | It checks `prefers-reduced-motion` before playing, and pauses and hides the video if the setting changes; `motion-reduce:hidden` hides the video in CSS too | real browser (`make check-reflow`): with reduced motion emulated, no video file is requested, the video stays hidden and unplayed, and the button stays hidden |
| Never for data saving | It does not play when `navigator.connection.saveData` is on | Not checked in a browser: `make check-reflow` does not emulate Save-Data. It is one condition beside the reduced-motion check, which is |
| No outside requests | The only thing it loads is the page's own video, by calling `play()`; no `fetch`, no `XMLHttpRequest`, no import | vitest: no network call or URL in the script; real browser: every request from every fixture and catalog page goes to the site itself |
| A pause button anyone can use | A `<button>` in the hero's corner, at least 44px by 44px, labelled "Pause the background video" or "Play the background video"; Enter and Space work because it is a native button | real browser: after load the button shows on the first screen, clear of the action bar; Enter pauses, Space plays again; the focus outline shows |
| Visible over any frame | Filled and lettered like the cover hero's scrim button (ADR 0013): an `on_scrim` fill, its icon in the solid scrim colour, an `on_scrim` focus outline, all over the scrim that covers the whole video | vitest, every theme: the fill and the outline against the scrim over a pure white and a pure black frame, and the icon on the fill |

Without the script, or before the video arrives, nothing moves: the video
and the button stay `hidden`, and the hero is its poster image, eager and at
high priority, exactly as a cover hero with a photograph. A slow connection
therefore sees a finished hero, and a browser that never runs the script
never downloads the video.

## Reasons

- **The moving hero is the point of the feature.** Option B keeps every page
  script-free but loses the ambient video, and asks two taps of anyone who
  wants to watch it.
- **The cost is small and bounded.** About 720 bytes, on one page of a site
  at most, with no dependency, no network request and no data from the site
  file, so it cannot carry client content or be steered by it.
- **The page never depends on it.** Everything a visitor needs is in the HTML
  and CSS. The script only adds the moving picture and its button.
- **Accessibility improves on a plain `autoplay`.** An `autoplay` video would
  move for visitors who ask for reduced motion, and could not be paused
  without script. This one never starts for them, and always has a button.

## Consequences

- "No JavaScript" in ADR 0010 now reads "no JavaScript but the hero video
  script". The render tests and the builder's fixture tests say so: a page
  carries no script unless it has a background video, and then exactly this
  one.
- A second script, or any growth of this one past its rules, needs a new
  ADR.
- When hosting adds a Content-Security-Policy (task 4.3), the policy must
  allow this inline script by its hash. The script is a constant, so its
  `sha256` is the same for every site and every build.
- A `cover` hero further down a page shows its video's poster only, as do
  the `split` and `centered` heroes.
- Background videos have their own size budget (4 MB), below a section
  video's (8 MB), because they download without being asked for.

## Alternatives considered

- **Option B**, above. Its full design is in the task 1.9 plan.
- **`autoplay` with no script.** It cannot be paused, so it fails WCAG 2.2.2,
  and it would play for visitors who ask for reduced motion.
- **A CSS-only pause control** (a checkbox and `:checked`). CSS can hide a
  video, but it cannot pause one: hidden, it keeps playing and downloading.
