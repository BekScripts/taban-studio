import type { ReactNode } from "react";
import type { SocialLinks } from "@solise/site-types";

import { AddressWithDirections } from "../blocks/address.tsx";
import { Icon } from "../blocks/icon.tsx";
import { OpeningHoursList } from "../blocks/opening-hours.tsx";
import { ServiceAreaList } from "../blocks/service-areas.tsx";
import { Text } from "../blocks/text.tsx";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { formatPhone } from "../format.ts";
import { PrimaryAction } from "./primary-action.tsx";

const LINK =
  "inline-flex min-h-tap min-w-tap items-center justify-center gap-2";
const TITLE_ROW = "flex items-center gap-2";
const TITLE = "small-heading text-subheading";

const SOCIAL: readonly (readonly [keyof SocialLinks, string])[] = [
  ["facebook", "Facebook"],
  ["instagram", "Instagram"],
  ["google_business_profile", "Google"],
  ["yelp", "Yelp"],
];

/**
 * The action bar: on phones, the site's primary action as one full-width
 * button fixed to the bottom of the screen, so it is always in reach. CSS
 * only. It has a solid background and a border above it, keeps clear of the
 * phone's home indicator, and is hidden from `md:` up and in print. The
 * footer is padded by the bar's height (`pb-bar`), so its last line is
 * never covered, and the page's `scroll-padding-bottom` keeps a focused
 * element from landing behind it.
 *
 * It is inside the footer so that it sits in a landmark and comes last in
 * the page's order.
 */
function ActionBar(): ReactNode {
  return (
    <div
      data-action-bar=""
      className="action-bar fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background px-4 md:hidden print:hidden"
    >
      <PrimaryAction full={true} />
    </div>
  );
}

/**
 * The foot of every page: the name and tagline, the phone, where to find
 * the business or where it works (by `business.serves`), opening hours,
 * social links, and the year. No "powered by" line. One column on phones,
 * two from `md:` and three from `lg:`: three columns at 768px are too
 * narrow for "Wednesday" and a whole opening period on one line.
 */
export function Footer(): ReactNode {
  const { site, context } = useRenderState();
  const { business } = site;
  // Where the business meets its customers decides what the footer shows:
  // the address and directions where they come to it, the service areas
  // where it goes to them, both for both.
  const visited = business.serves !== "on_site";
  const travels = business.serves !== "at_location";
  const areas = travels ? (business.service_areas ?? []) : [];
  const social = SOCIAL.flatMap(([key, label]) => {
    const href = business.social?.[key];
    return href ? [{ key, label, href }] : [];
  });
  const year = context.year ?? new Date().getFullYear();
  return (
    <footer className="border-t border-border bg-surface pb-bar md:pb-0">
      <div className="mx-auto grid max-w-content gap-5 px-4 py-6 md:grid-cols-2 lg:grid-cols-3">
        <div className="flex flex-col gap-2">
          <h2 className={TITLE}>{business.name}</h2>
          <Text value={business.tagline} tone="muted" />
          <Fill value={business.phone}>
            {(phone) => (
              <p>
                <a href={`tel:${phone}`} className={LINK}>
                  <Icon name="phone" />
                  {formatPhone(phone)}
                </a>
              </p>
            )}
          </Fill>
          {/* A business that only goes to its customers keeps its address
              in the file but never shows it: many tradespeople work from
              home. */}
          {visited ? <AddressWithDirections /> : null}
        </div>
        {areas.length === 0 ? null : (
          <div className="flex flex-col gap-2">
            <div className={TITLE_ROW}>
              <Icon name="map-pin" className="text-subheading" />
              <h2 className={TITLE}>Service areas</h2>
            </div>
            <ServiceAreaList areas={areas} />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <div className={TITLE_ROW}>
            <Icon name="clock" className="text-subheading" />
            <h2 className={TITLE}>Opening hours</h2>
          </div>
          <OpeningHoursList hours={business.hours} />
        </div>
      </div>
      <div className="mx-auto flex max-w-content flex-wrap items-center gap-x-5 px-4 pb-6">
        {social.length === 0 ? null : (
          <ul aria-label="Social links" className="flex flex-wrap gap-x-5">
            {social.map(({ key, label, href }) => (
              <li key={key}>
                <a href={href} className={LINK}>
                  {label}
                  <Icon name="external-link" className="text-small" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className="text-small text-muted-text">
          © {year} {business.name}
        </p>
      </div>
      <ActionBar />
    </footer>
  );
}
