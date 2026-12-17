# 0013. A scrim for the cover hero: one exception to the solid-panel rule

- Status: Accepted
- Date: 2026-12-17

## Context

Since task 1.3b, text over a picture has always sat on a solid panel in a
theme colour (the `site-section` skill, "Text over an image"). The rule
exists because nothing can check the contrast of text drawn straight onto a
photograph: axe-core runs without layout, and a photo can be any colour
anywhere. A solid panel reuses colour pairs every theme already passes.

Task 1.7c adds the `cover` hero: one photograph edge to edge with the
headline over it. It is the most common opening of a small-business site,
and a solid panel in the middle of it is not the same thing. The orchestrator
approved one exception (D22), on the condition that it is checked as
strictly as a panel.

The earlier objection to a translucent overlay still stands: it needs light
text, and no theme colour is light in every theme (`bold` is a dark theme).
So the exception cannot borrow existing tokens.

## Decision

We will draw the cover hero's text on a **scrim**: a dark veil over the whole
photograph, with a text colour of its own.

- **Two things per theme, as tokens** (`scrim` in the theme catalogue): the
  scrim's `colour` and `opacity`, and its `text` colour, a near white.
- **The scrim covers the whole picture**, at one strength. Text may then sit
  anywhere on it, and there is no gradient whose weak end could end up under
  a line of text on some screen.
- **Checked by arithmetic, on both sides.** The scrim is blended at its
  opacity over a pure white pixel and a pure black pixel, the two extremes a
  photo can show. The text colour must reach 4.5:1 against both results, in
  every theme. Python checks the catalogue; the section library's test
  checks the properties it writes. The opacity has a floor of 0.5 in the
  model.
- **Only the scrim's own colours are drawn on it.** The heading and the
  subheading are in the scrim's text colour. The button is a `scrim`
  variant: filled with the text colour, lettered in the scrim's colour,
  solid. A test fails if a theme's text, muted text or primary colour
  appears inside the cover.
- **Colour overrides never reach it.** A site file's `primary_colour` and
  `accent_colour` leave the three scrim properties unchanged, so an override
  cannot make the hero unreadable. That is also why the button is not the
  theme's primary button: a dark primary would vanish on a dark scrim.
- **Without a picture there is no scrim.** A `cover` hero with no image is
  drawn as the `centered` layout.
- **Everywhere else the solid-panel rule stands.** The `centered` hero and
  the call to action band still use `Backdrop`.

## Alternatives considered

- **A solid panel in the cover, as in the centred hero.** Rejected: it is
  the layout we already have, and not what a cover is.
- **A gradient scrim, dark where the text is and clear elsewhere.** Rejected
  for now: where the text sits changes with the screen and the length of the
  headline, so "full strength wherever text can sit" would have to be proved
  per layout. A uniform scrim needs no such proof.
- **The theme's primary button on the scrim.** Rejected: its fill against
  the scrim is as low as 1.3:1 with the `clean` theme's own primary, and an
  override can make it worse.
- **A text shadow or outline instead of a scrim.** Rejected: it cannot be
  measured, and reads badly on busy photos.

## Consequences

- A cover photograph is dimmed by about 60% in every theme. Photos read as
  atmosphere, not as detail; a business whose photo must be seen clearly
  should use the `split` hero.
- The scrim is three more theme properties and one more button variant to
  keep. A new theme must define its scrim, and the catalogue test fails
  until it passes.
- The hero button on a cover is white with dark letters in every theme, not
  the brand colour. The brand colour still shows in the header and in the
  action bar on phones.
- Any future text over a picture is still a panel unless a new decision says
  otherwise. The scrim is for the cover hero only.
