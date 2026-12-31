/**
 * `/clients/[clientId]/intake`: a client's intake, read-only.
 *
 * Every fact shows which state it is in, in words, not only in colour: its
 * value when known, "Not known yet" when nobody has supplied it, and what
 * the business lacks ("No website") when it doesn't apply. What the intake
 * still needs before it's complete is listed first, each linked to its field
 * in the form.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import button from "../../../../../components/button.module.css";
import { Empty } from "../../../../../components/empty.tsx";
import { Problem } from "../../../../../components/problem.tsx";
import { isUuid } from "../../../../../lib/ids.ts";
import {
  ADDRESS_PARTS,
  DAYS,
  NONE_LABELS,
  PACKAGES,
  SERVES,
  fieldId,
} from "../../../../../lib/intake-form.ts";
import { BUSINESS_KINDS, labelOfText } from "../../../../../lib/labels.ts";
import { requireMember } from "../../../../../lib/member.ts";
import { shown, teamServices } from "../../../../../lib/services.ts";

import shared from "../../clients.module.css";

import styles from "./intake.module.css";

export const metadata = { title: "Intake" };

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

type Fact =
  | { readonly state: "known"; readonly value: string }
  | { readonly state: "unknown" }
  | { readonly state: "not_applicable" }
  | undefined;

function Unknown() {
  return <span className={styles.unknown}>Not known yet</span>;
}

/** A fact, shown so its state is plain without colour. */
function show(
  fact: Fact,
  none = "None",
  label?: (value: string) => string,
): ReactNode {
  if (fact?.state === "known")
    return label === undefined ? fact.value : label(fact.value);
  if (fact?.state === "not_applicable")
    return <span className={styles.none}>{none}</span>;
  return <Unknown />;
}

export default async function IntakePage({
  params,
}: {
  readonly params: Promise<{ readonly clientId: string }>;
}) {
  const gate = await requireMember();
  if (!gate.ok) return <Problem failure={gate.failure} retry={gate.path} />;
  const { clientId } = await params;
  if (!isUuid(clientId)) notFound();
  const services = await teamServices();
  const [found, detail] = await Promise.all([
    services.getClient(clientId),
    services.getIntake(clientId),
  ]);
  for (const outcome of [found, detail]) {
    if (outcome.ok) continue;
    const { failure } = outcome;
    if (
      failure.kind === "problem" &&
      failure.problem.code === "client.not_found"
    ) {
      notFound();
    }
    return (
      <Problem failure={await shown(failure, gate.path)} retry={gate.path} />
    );
  }
  if (!found.ok || !detail.ok) return null;
  const client = found.data;
  const { current, missing, still_to_ask: toAsk, complete } = detail.data;
  const edit = `/clients/${clientId}/intake/edit`;
  const editable = client.status !== "archived";

  const crumbs = (
    <nav aria-label="Breadcrumb">
      <ol className={shared.crumbs}>
        <li>
          <Link href="/clients">Clients</Link>
        </li>
        <li>
          <Link href={`/clients/${clientId}`}>{client.name}</Link>
        </li>
      </ol>
    </nav>
  );

  if (current === null) {
    return (
      <section aria-labelledby="intake-title" className={styles.page}>
        {crumbs}
        <h1 id="intake-title">Intake: {client.name}</h1>
        <Empty words="Nothing has been saved yet.">
          {editable ? (
            <Link href={edit} className={button.primary}>
              Fill in the intake
            </Link>
          ) : null}
        </Empty>
      </section>
    );
  }

  const { intake } = current;
  const business = intake.business ?? {};
  const contact = intake.contact ?? {};
  const presence = intake.presence ?? {};
  const kindLabel = (value: string) => labelOfText(BUSINESS_KINDS, value);
  const servesLabel = (value: string) => labelOfText(SERVES, value);
  const packageLabel = (value: string) => labelOfText(PACKAGES, value);
  const none = (name: string) => NONE_LABELS.get(name) ?? "None";
  const hours = intake.hours;

  return (
    <section aria-labelledby="intake-title" className={styles.page}>
      {crumbs}
      <h1 id="intake-title">Intake: {client.name}</h1>
      <p>
        <strong>{complete ? "Complete" : "Draft"}</strong>. Version{" "}
        {current.number}, saved {WHEN.format(new Date(current.saved_at))} UTC.
      </p>
      {editable ? (
        <p>
          <Link href={edit} className={button.primary}>
            Change the intake
          </Link>
        </p>
      ) : (
        <p>This client is archived, so its intake can&apos;t change.</p>
      )}

      {missing.length === 0 ? null : (
        <section aria-labelledby="missing-title" className={styles.gaps}>
          <h2 id="missing-title">Still needed before it&apos;s complete</h2>
          <ul>
            {missing.map((gap) => (
              <li key={gap.field}>
                {editable ? (
                  <Link href={`${edit}#${anchor(gap.field)}`}>{gap.label}</Link>
                ) : (
                  gap.label
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {toAsk.length === 0 ? null : (
        <section aria-labelledby="ask-title" className={styles.gaps}>
          <h2 id="ask-title">Still to ask</h2>
          <ul>
            {toAsk.map((gap) => (
              <li key={gap.field}>{gap.label}</li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="business-title" className={styles.section}>
        <h2 id="business-title">Business</h2>
        <dl className={styles.facts}>
          <dt>Name</dt>
          <dd>{show(business.name)}</dd>
          <dt>What they do</dt>
          <dd>{show(business.trade)}</dd>
          <dt>Kind</dt>
          <dd>{show(business.kind, "None", kindLabel)}</dd>
          <dt>Where they meet customers</dt>
          <dd>{show(business.serves, "None", servesLabel)}</dd>
          <dt>Address</dt>
          <dd>
            {business.address?.state === "known"
              ? ADDRESS_PARTS.map(([part]) =>
                  business.address?.state === "known"
                    ? business.address.value[part]
                    : "",
                ).join(", ")
              : show(business.address, none("business.address"))}
          </dd>
          <dt>Places they travel to</dt>
          <dd>
            {(business.service_areas ?? []).length === 0 ? (
              <span className={styles.none}>None recorded</span>
            ) : (
              (business.service_areas ?? []).join(", ")
            )}
          </dd>
        </dl>
      </section>

      <section aria-labelledby="contact-title" className={styles.section}>
        <h2 id="contact-title">Contact</h2>
        <dl className={styles.facts}>
          <dt>Public phone</dt>
          <dd>{show(contact.phone)}</dd>
          <dt>Email for leads</dt>
          <dd>{show(contact.lead_email)}</dd>
          <dt>Online booking</dt>
          <dd>{show(contact.booking_url, none("contact.booking_url"))}</dd>
          <dt>Online ordering</dt>
          <dd>{show(contact.order_url, none("contact.order_url"))}</dd>
        </dl>
      </section>

      <section aria-labelledby="services-title" className={styles.section}>
        <h2 id="services-title">Services</h2>
        {(intake.services ?? []).length === 0 ? (
          <p>
            <span className={styles.none}>None recorded</span>
          </p>
        ) : (
          <dl className={styles.facts}>
            {(intake.services ?? []).map((service, index) => (
              <div key={index} className={styles.pair}>
                <dt>{service.name}</dt>
                <dd>
                  {service.description === null ||
                  service.description === undefined
                    ? null
                    : `${service.description} `}
                  Price: {show(service.price, "Not published")}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section aria-labelledby="hours-title" className={styles.section}>
        <h2 id="hours-title">Hours</h2>
        {hours?.state === "known" ? (
          <>
            <dl className={styles.facts}>
              {DAYS.map(([day, dayName]) => {
                const own = hours.value.periods.filter(
                  (period) => period.day === day,
                );
                return (
                  <div key={day} className={styles.pair}>
                    <dt>{dayName}</dt>
                    <dd>
                      {own.length === 0
                        ? "Closed"
                        : own
                            .map((period) => `${period.opens}–${period.closes}`)
                            .join(", ")}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {hours.value.note === null ||
            hours.value.note === undefined ? null : (
              <p>{hours.value.note}</p>
            )}
          </>
        ) : (
          <p>
            <Unknown />
          </p>
        )}
      </section>

      <section aria-labelledby="presence-title" className={styles.section}>
        <h2 id="presence-title">Online</h2>
        <dl className={styles.facts}>
          <dt>Website</dt>
          <dd>{show(presence.website, none("presence.website"))}</dd>
          <dt>Facebook</dt>
          <dd>{show(presence.facebook, none("presence.facebook"))}</dd>
          <dt>Google Business Profile</dt>
          <dd>
            {show(
              presence.google_business_profile,
              none("presence.google_business_profile"),
            )}
          </dd>
          <dt>Instagram</dt>
          <dd>{show(presence.instagram, none("presence.instagram"))}</dd>
          {(presence.other_links ?? []).map((link, index) => (
            <div key={index} className={styles.pair}>
              <dt>{link.label}</dt>
              <dd>{link.url}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="package-title" className={styles.section}>
        <h2 id="package-title">Package</h2>
        <p>{show(intake.package, "None", packageLabel)}</p>
      </section>

      <section aria-labelledby="notes-title" className={styles.section}>
        <h2 id="notes-title">Notes</h2>
        {intake.notes === null || intake.notes === undefined ? (
          <p>
            <span className={styles.none}>None</span>
          </p>
        ) : (
          <p className={styles.notes}>{intake.notes}</p>
        )}
      </section>

      <p className={styles.back}>
        <Link href={`/clients/${clientId}`}>Back to {client.name}</Link>
      </p>
    </section>
  );
}

/** The form element a gap's field is shown in. */
function anchor(field: string): string {
  if (field === "services") return "services";
  if (field === "hours") return "hours";
  return fieldId(field);
}
