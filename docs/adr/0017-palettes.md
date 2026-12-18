# 0017. Palettes: three colours, derived into each theme, curated per theme

- Status: Accepted
- Date: 2026-12-18

## Context

Two clients in the same trade usually get the same theme, so their sites
look alike. A theme fixes fonts, shapes, spacing and nine colour roles, and a
site file could only change two of those colours (`primary_colour`,
`accent_colour`). Task 1.11a adds named palettes the site file (and, from
task 3.6, the generator) can choose from, so the same theme can carry a
different mood.

Three questions had to be settled:

1. What a palette is, and how its few colours become a theme's nine roles
   and its scrim.
2. Where that happens, so the Python checks and the web pages can never
   disagree.
3. Which palettes may be used with which themes.

## Decision

**A palette is three colours:** a light **tone**, a **deep** colour and an
**accent**, with a mood (calm, fresh, warm, earthy, luxurious, bold,
playful, clinical). Twelve to start, in `solise_domain.themes.palettes`.

**One fixed rule derives the theme's colours** (`palette_tokens`):

| Role | Light themes (clean, warm, soft, editorial) | Dark themes (bold, rich) |
| --- | --- | --- |
| background | tone mixed half with white | deep mixed 78% with black |
| surface | tone | deep mixed 66% with black |
| text | deep mixed half with black | tone mixed half with white |
| primary | deep | the nearest shade of the accent that reaches 4.6:1 on both |
| muted text | the furthest mix of the text that keeps 4.6:1 on background and surface | the same |
| border | the furthest mix of the text toward the background that keeps 3.1:1 | the same |
| on primary, on accent | black or white, whichever contrasts more | the same |
| scrim | deep mixed 75% with black, at the theme's own opacity, white text | deep mixed 85% with black |

The theme keeps its fonts, shapes, spacing and scrim opacity. A primary or
accent override applies on top, and the existing override rule checks it
against the palette's background and surface.

**Python derives; the web reads.** `make contracts` writes every palette's
resolved colours and scrim for each theme it is made for to
`contracts/palettes.json`, generated into `@solise/site-types`. The section
library only looks them up (`baseTokens` in `theme.ts`), and a parity file
(`theme-override-cases.json`) holds both sides to the same results.

**Allowed means curated, with contrast as the floor.** Every palette passes
every contrast pair in all six themes with this rule, so contrast alone
would allow every pair. Each palette instead lists the themes it is made
for (a playful palette is not offered for a dark restaurant theme). A test
checks every listed pair against every contrast pair, the scrim over a pure
white and a pure black frame, and the scrim's darkness, so a pair that
fails can never be listed. Validation refuses an unlisted pair and names
the themes the palette is made for.

## Consequences

- A site can change its whole colour mood in one field, safely: every
  allowed combination is checked, and the web side cannot drift from the
  Python checks.
- The generator (3.6) has a short, curated list per theme to choose from.
- Adding a palette is a data change in one file, plus `make contracts`; its
  derived colours and contrast appear on the themes reference page.
- The derived muted text and borders sit just above their minimums (about
  4.6:1 and 3.1:1). That is by design (as light as still passes), but it
  leaves less margin than some hand-tuned themes.
- A palette cannot express a two-tone brand beyond deep and accent; a brand
  primary override covers the common case.

## Alternatives considered

- **Nine colours per palette, hand-tuned per theme.** Precise, but 12
  palettes across 6 themes is 648 colours to keep right by hand.
- **Allowed means passes contrast.** It would allow every pair, including
  ones that do not suit the theme's purpose, and give validation nothing to
  refuse.
- **Deriving on both sides.** Two implementations of colour arithmetic
  would drift; exporting the resolved colours keeps one.
