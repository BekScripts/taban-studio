---
name: site-effect
description: Add or change a visual effect on client sites (an entrance, a reveal, a scroll-linked or hover effect) in CSS only. Covers what each kind of effect suits, the guards every effect sits behind (support, reduced motion, the site's motion setting, hover and pointer), the properties an effect may change, the "finished when shown" rule, and the tests and real-browser checks to add. Use whenever the task mentions an effect, an animation, motion, a reveal, parallax, a hover effect, scroll-driven animation, or theme.motion.
---

# Effects

Every effect on a client site is a reviewed building block, in CSS only,
that the site file switches on: through `theme.motion` (`none`, `subtle`,
`lively`) or a section's layout. No script (the one script a site may carry
is the hero video's, ADR 0015). The effects live in
`web/packages/sections/src/css/styles.css`; their keyframes are `@theme`
keys there, so a page that uses no effect carries none of their CSS.

## The effects there are

| Effect | Turned on by | Where | How |
| --- | --- | --- | --- |
| Rise | `subtle`, `lively` | each block in a section, each card of a `[data-cards]` list | `translate` from below, `view()` |
| Picture fade | `subtle` | `img`, `video` in a moving section | `opacity`, `view()` |
| Image reveal | `lively` | `img`, `video` in a moving section | `clip-path: inset(12%)` to none, `view()` |
| Carousel depth | `subtle`, `lively` | the reviews carousel's cards, below `md` | `scale` 0.94 to 1, `view(inline)` |
| Team fan-out | `lively`, mouse only | team grid photos | `translate` and `rotate` transitions on hover and focus |
| Hero drift | `lively` | a first-section cover hero's picture | `scale`, `translate`, `scroll()` |
| Before-and-after wipe | `before_after` in `wipe`, with motion on | the after photo of each pair | `clip-path` from `inset(0 100% 0 0)` to none, a named view timeline on the pair |

Before-and-after photos and the first visible section never take the
entrance effects; the shell (header, footer, action bar) never moves.

## What an effect suits

- **An entrance** (rise, fade, reveal): content arriving as it scrolls in.
  It must be finished by the time its element is shown (below).
- **A scroll-linked effect** (depth, drift, wipe): a value that follows the
  scroll position on purpose. It never hides text and never fades.
- **A hover effect** (fan-out): feedback under a mouse. Never on touch, and
  never something a visitor must hover to see.
- **Not here:** effects that suit apps rather than sites, anything that
  needs script (task 1.11b, decision D27), WebGL or canvas.

## The guards

Every effect sits behind all of these. Without them it is not there: the
element is drawn in its final place, fully visible.

1. **Support:** `@supports (animation-timeline: view()) and
   (animation-range: …)` for scroll-driven effects, with the exact range the
   effect uses, so a browser that cannot read the range gets none of it.
2. **Reduced motion:** `@media (prefers-reduced-motion: no-preference)`.
3. **The site's setting:** the class that carries it (`motion-subtle`,
   `motion-lively` from `Section`; `ba-wipe` from the before-and-after
   component only when motion is on). Nothing for `motion: none`.
4. **A hover effect:** `@media (hover: hover) and (pointer: fine)` as well.

## The rules

- **Only `transform`, `translate`, `scale`, `rotate`, `opacity` and
  `clip-path` change.** Nothing that moves the layout, so CLS stays 0.
- **Text never fades.** Blocks and cards rise; only `img` and `video` fade
  or reveal. A label clipped together with its own photo (the wipe) is not
  hidden text, but the words a visitor needs (a caption) stay outside every
  clip.
- **Finished when shown.** An entrance ends within its element's first 5rem
  on screen, or by the time a shorter element is wholly on screen
  (`animation-range: entry 0% entry min(100%, 5rem)`). On phones the screen
  ends at the action bar: `view()` measures from the scroll padding.
- **Nothing runs at load.** Every effect is driven by scroll, or by hover;
  never by time.
- **Never the same effect twice, nested.** A card that rises does not sit in
  a block that rises.
- **Both images of a comparison are always seeable.** Without motion, a
  wipe is drawn as the side-by-side layout.

## Add an effect

1. Decide which motion setting (or layout) turns it on, and what it suits.
2. Write it as a `@utility` or inside the motion utilities, behind the
   guards, with its keyframes as an `--animate-*` key in the `@theme` block.
3. Mark what it applies to with a data attribute (`data-cards`,
   `data-carousel`, `data-ba`), never with a new class on every element.
4. Tests in `src/sections/sections.test.ts`, "scroll motion" and the
   section's own suite:
   - its CSS is built only for its settings, inside both guards;
   - it animates only the allowed properties;
   - the markers are on the right elements.
5. The real-browser check in `web/apps/builder/scripts/check-reflow.ts`:
   - an entrance is covered by "finished when shown" (every `view()` effect
     reaches progress 1 once shown enough) without new code;
   - a scroll-linked or hover effect needs its own check (see carousel
     depth, the wipe and the fan-out there), and its animation name in
     `CONTINUOUS` so the entrance rule skips it;
   - the reduced-motion and no-support passes must still find nothing
     moving, faded, scaled or clipped.
6. Add it to the table above, and look at it in the catalog: each section's
   page has a "motion" row of scrolling phone frames.

## Checklist

- [ ] Turned on only by its motion setting or layout; nothing for `none`
- [ ] Behind support, reduced motion and (for hover) hover-and-pointer guards
- [ ] Only transforms, opacity and clip-path; text never fades
- [ ] Finished when shown, or checked as scroll-linked on purpose
- [ ] Keyframes as `@theme` keys; markers as data attributes
- [ ] Section tests and a real-browser check; `make check-reflow` passes
