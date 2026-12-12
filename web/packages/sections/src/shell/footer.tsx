import type { ReactNode } from "react";
import type {
  OpeningHours,
  PostalAddress,
  SocialLinks,
} from "@solise/site-types";

import { Text } from "../blocks/text.tsx";
import { useRenderState } from "../context.tsx";
import { Fill } from "../fill.tsx";
import { formatDay, formatPhone, WEEKDAYS } from "../format.ts";

const LINK = "inline-flex min-h-tap items-center";
const TITLE = "font-heading text-subheading";

const SOCIAL: readonly (readonly [keyof SocialLinks, string])[] = [
  ["facebook", "Facebook"],
  ["instagram", "Instagram"],
  ["google_business_profile", "Google"],
  ["yelp", "Yelp"],
];

function Hours({ hours }: { readonly hours: OpeningHours }): ReactNode {
  return (
    <>
      <dl>
        {WEEKDAYS.map(([day, name]) => (
          <div key={day} className="flex flex-wrap gap-x-3">
            <dt>{name}</dt>
            <dd>{formatDay(hours.periods, day)}</dd>
          </div>
        ))}
      </dl>
      {hours.note == null ? null : <Text value={hours.note} tone="muted" />}
    </>
  );
}

function Address({ address }: { readonly address: PostalAddress }): ReactNode {
  return (
    <address className="not-italic">
      {address.street}
      <br />
      {address.city}, {address.region} {address.postal_code}
    </address>
  );
}

/**
 * The foot of every page: the name and tagline, contact details, service
 * areas, opening hours, the address if the business publishes one, social
 * links, and the year. No "powered by" line.
 */
export function Footer(): ReactNode {
  const { site, context } = useRenderState();
  const { business } = site;
  const areas = business.service_areas ?? [];
  const social = SOCIAL.flatMap(([key, label]) => {
    const href = business.social?.[key];
    return href ? [{ key, label, href }] : [];
  });
  const year = context.year ?? new Date().getFullYear();
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-content gap-5 px-4 py-6 md:grid-cols-3">
        <div className="flex flex-col gap-2">
          <h2 className={TITLE}>{business.name}</h2>
          <Text value={business.tagline} tone="muted" />
          <Fill value={business.phone}>
            {(phone) => (
              <p>
                <a href={`tel:${phone}`} className={LINK}>
                  {formatPhone(phone)}
                </a>
              </p>
            )}
          </Fill>
          {business.address == null ? null : (
            <Fill value={business.address}>
              {(address) => <Address address={address} />}
            </Fill>
          )}
        </div>
        {areas.length === 0 ? null : (
          <div className="flex flex-col gap-2">
            <h2 className={TITLE}>Service areas</h2>
            <ul>
              {areas.map((area, index) => (
                // The list is fixed for a render, so the index is a stable key.
                <li key={index}>
                  <Text value={area} as="span" />
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <h2 className={TITLE}>Opening hours</h2>
          <Fill value={business.hours}>
            {(hours) => <Hours hours={hours} />}
          </Fill>
        </div>
      </div>
      <div className="mx-auto flex max-w-content flex-wrap items-center gap-x-5 px-4 pb-6">
        {social.length === 0 ? null : (
          <ul aria-label="Social links" className="flex flex-wrap gap-x-5">
            {social.map(({ key, label, href }) => (
              <li key={key}>
                <a href={href} className={LINK}>
                  {label}
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className="text-small text-muted-text">
          © {year} {business.name}
        </p>
      </div>
    </footer>
  );
}
