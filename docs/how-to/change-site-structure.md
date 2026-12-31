---
type: how-to
title: Change a site's structure
---

# Change a site's structure

Change a site's look, its main button, and the sections on each page in the
team app, and save each change as the site's next version. The preview shows
each save.

## Before you start

- The site needs a version: generated, or saved from a site file on the
  site's page.
- Pages themselves can't be added, removed or renamed here: a page's address
  changes links, so that is a task of its own.
- The words, photos and options inside a section are edited in the page's
  content part: see [Edit a site's content](edit-site-content.md).

## Steps

1. Open the site's page, and under **Structure** choose a part:
   - **Look**: the theme, its palette, the primary and accent colours, and
     motion;
   - **Main button**: what the site's main buttons ask visitors to do;
   - **Sections on** a page: that page's sections, in order.

   Opening a page's sections shows that page in the preview.

2. Make the changes. Every button other than Save (**Move up**, **Move
   down**, **Remove**, **Add this section**, and the colour choices) changes
   the form only; nothing is saved until you press Save.

3. Press **Save** (or Enter in a field). The save makes one new version, with
   a note saying what changed, and the preview shows it.

Switching part, or the preview's page or width, leaves the form: save first.

## Look

- **Theme** and **Palette**: only the palettes made for the theme are
  listed. After choosing another theme, press **Show palettes for this
  theme**.
- **Primary colour** and **Accent colour**: `#` and six hex digits, as
  `#1f6b3a`. Leave one empty for the theme's own.
- **Motion**: how sections move as a visitor scrolls. Visitors who ask for
  reduced motion never see it.

### If a colour doesn't read well

The primary colour is also used for text, so it must stand out against the
page. If it doesn't, or the palette isn't made for the theme, nothing is
saved. The form says why, with the contrast ratios, and offers:

- **Use** the nearest shade of the same colour that reads well;
- **Use** the colour **as the accent** instead (the accent is only ever a
  fill, so any colour reads well there). It replaces the accent you chose;
- **Remove the primary colour override**, for the theme's own;
- **Pick another palette** made for the theme;
- **Keep** the theme you had.

Choose one, then press **Save**. A colour is never changed or dropped
without that choice.

## Main button

Only the actions the site has what it needs for are offered:

| Action | Needs |
| --- | --- |
| Call | the business's phone number |
| Get a quote | a quote form section, not hidden, on any page |
| Book online | the booking link, in Business |
| Order online | the online ordering link, in Business |

The others are listed with what to add first. A fact that is still to fill
in counts, but a site with anything still to fill in can't be published.

## Sections on a page

Each section shows its type, its heading and its id.

- **Layout**: only the layouts its type has.
- **Hide from the site**: the section stays in the file, and is marked
  hidden here, but isn't shown on the site.
- **Move up** and **Move down**.
- **Remove**: asks first. Press **Yes, remove it**, or **Keep it**; then
  Save. Earlier versions keep what it held.

A page needs at least one section. While the main button asks for a quote,
the last quote form that is shown can't be removed or hidden: change the
main button first.

### Add a section

1. Under **Add a section**, choose the section and its layout, and where it
   goes.
2. Press **Add this section**. It appears in the list, marked new.
3. Press **Save**.

Nothing is written for you. Headings and texts start as **Still to fill
in**, each with a note of what to write; fill them in in the page's content
part once saved. Some sections can't start that way, and ask for what they
need before they can be saved:

- **Reviews**: the first review, with the reviewer's name, their words
  exactly as published, and where it was published. Once saved it can't be
  changed: see [Reviews](edit-site-content.md#reviews).
- **Gallery**, **Video** and **Before after**: the photos or video they
  show, from the site's own. They are offered only when the site has them.
- **Team**: add people only as the business names them.

A **Location** section is never offered for a business that only goes to
its customers, and **Booking** only once the booking link is in Business.

A new section gets its id when it is saved: its type, as `faq`, or `faq-2`
if that is taken anywhere in the site. The id never changes after that.

## If a save is refused

It works as in the content editor: see
[If a save is refused](edit-site-content.md#if-a-save-is-refused).

## Related

- [Edit a site's content](edit-site-content.md)
- [Themes](../reference/themes.md): every theme, palette and contrast rule
- [Site file](../reference/site-file.md): every section type and layout
