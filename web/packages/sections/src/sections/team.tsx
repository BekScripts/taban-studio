import type { ReactNode } from "react";
import type { TeamMember, TeamSection } from "@solise/site-types";

import {
  Button,
  Heading,
  Image,
  Section,
  SIZES,
  Text,
  useCardClasses,
} from "../blocks/index.ts";
import { useRenderState } from "../context.tsx";
import { personBookingLabel } from "../labels.ts";

/** From this many members, the grid takes a fourth column on wide screens. */
const MANY = 8;

/** From this many members, the grid is two to a row on phones. */
const PAIRS_ON_PHONES = 3;

/**
 * A member's initials, for the circle a grid card shows when the section has
 * no photos: the first letter of the first and the last word of the name,
 * as the site file spells it. Empty while the name is a placeholder.
 */
export function initials(name: TeamMember["name"]): string {
  if (typeof name !== "string") return "";
  const words = name.trim().split(/\s+/u);
  const first = Array.from(words[0] ?? "")[0] ?? "";
  const last =
    words.length > 1 ? (Array.from(words.at(-1) ?? "")[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

/**
 * A grid card's name, role and bio: exactly the site file's words. The
 * cards can be two to a row on a phone, so the bio is in small text, as on
 * a services tile. The name keeps the sub-heading size: a fine heading face
 * is never set smaller (the soft theme).
 */
function MemberText({ member }: { readonly member: TeamMember }): ReactNode {
  return (
    <>
      <div className="flex flex-col gap-1">
        <Heading text={member.name} sub={true} />
        <Text value={member.role} tone="muted" />
      </div>
      {member.bio == null ? null : <Text value={member.bio} tone="muted" />}
    </>
  );
}

/**
 * A member's own booking button: secondary, opening their booking page in
 * a new tab. "Book with <first name>" where customers book a person, the
 * business's booking label otherwise (`personBookingLabel`); either way its
 * accessible name carries their full name.
 */
function BookWith({
  member,
  full,
}: {
  readonly member: TeamMember;
  /** As wide as the card. */
  readonly full: boolean;
}): ReactNode {
  const { site } = useRenderState();
  if (member.booking_url == null) return null;
  const { label, accessibleName } = personBookingLabel(
    site.business.kind,
    typeof member.name === "string" ? member.name : null,
  );
  return (
    <Button
      href={member.booking_url}
      variant="secondary"
      external={true}
      full={full}
      compact={true}
      label={accessibleName}
    >
      {label}
    </Button>
  );
}

/**
 * The people customers meet, in the site file's order: each with their
 * name, their role and, if given, a short bio. Every word comes from the
 * site file; nothing is added about anyone.
 *
 * - `grid`: a card per person, in the other tone, with the photo on top,
 *   cropped square. One to a row on phones for one or two people, two from
 *   three; two from `md:`, three from `lg:`, four from `lg:` with eight or
 *   more. A short last row is centred, and the cards in a row are as tall
 *   as the tallest.
 * - `list`: compact rows, a small round photo beside the name and role, the
 *   bio below. One column on phones, two from `lg:`.
 *
 * Photos are all or none: they show only when every member has one. Without
 * them a grid card shows the person's initials in a primary-coloured circle,
 * which is decoration and hidden from screen readers, and a list row shows
 * no picture. Without a heading the section keeps "Our team" for screen
 * readers only.
 *
 * Booking buttons are all or none too: when every member has a booking
 * page, each has a button to it under their words; when only some do, none
 * shows, so no one looks unbookable beside a colleague. With buttons, the
 * grid is one card to a row on phones, so each button reads on one line.
 */
export function Team({
  section,
}: {
  readonly section: TeamSection;
}): ReactNode {
  const card = useCardClasses();
  const { members } = section;
  const withPhotos = members.every((member) => member.photo_id != null);
  const withBooking = members.every((member) => member.booking_url != null);
  const heading = (
    <div className="flex flex-col gap-3 md:w-2/3">
      {section.heading == null ? (
        <Heading text="Our team" visuallyHidden={true} />
      ) : (
        <Heading text={section.heading} />
      )}
      {section.intro == null ? null : (
        <Text value={section.intro} tone="lead" />
      )}
    </div>
  );

  if (section.layout === "list") {
    return (
      <Section section={section}>
        {heading}
        <ul
          data-cards=""
          data-team-list=""
          className="mt-6 grid gap-x-7 lg:grid-cols-2"
        >
          {members.map((member, index) => (
            // The list is fixed for a render, so the index is a stable key.
            <li
              key={index}
              data-team-member=""
              className="flex flex-col gap-3 border-t border-border py-5"
            >
              <div className="flex items-center gap-4">
                {!withPhotos || member.photo_id == null ? null : (
                  <Image
                    mediaId={member.photo_id}
                    sizes="5rem"
                    className="aspect-square size-7 shrink-0 rounded-full object-cover"
                  />
                )}
                <div className="flex min-w-0 flex-col gap-1">
                  <Heading text={member.name} sub={true} />
                  <Text value={member.role} tone="muted" />
                </div>
              </div>
              {member.bio == null ? null : <Text value={member.bio} />}
              {withBooking ? (
                <div>
                  <BookWith member={member} full={false} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>
    );
  }

  // Two to a row on phones from three members, unless each card carries a
  // booking button: then one, so "Book with <name>" reads on one line.
  const phones =
    members.length >= PAIRS_ON_PHONES && !withBooking ? "tiles-2" : "tiles-1";
  const wide =
    members.length <= 2
      ? ""
      : members.length >= MANY
        ? " lg:tiles-4"
        : " lg:tiles-3";
  return (
    <Section section={section}>
      {heading}
      <ul
        data-cards=""
        data-team-grid=""
        className={`mt-6 tiles ${phones} md:tiles-2${wide}`}
      >
        {members.map((member, index) => (
          <li
            key={index}
            data-team-member=""
            className={`tile flex flex-col gap-3 p-3 md:p-4 ${card}`}
          >
            {withPhotos && member.photo_id != null ? (
              <Image
                mediaId={member.photo_id}
                sizes={SIZES.tile}
                className="aspect-square w-full rounded-small object-cover"
              />
            ) : (
              <span
                aria-hidden="true"
                data-initials=""
                className="flex size-7 items-center justify-center rounded-full bg-primary small-heading text-subheading text-on-primary"
              >
                {initials(member.name)}
              </span>
            )}
            <MemberText member={member} />
            {withBooking ? (
              // At the foot of the card, so a row's buttons line up.
              <div className="mt-auto pt-2">
                <BookWith member={member} full={true} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
