/**
 * `/clients/[clientId]`: a client, its sites, and where its intake stands:
 * none yet, a draft with what is missing, or complete. A new site is added
 * here, and opens its own page.
 */
import Link from "next/link";
import { notFound } from "next/navigation";

import { Problem } from "../../../../components/problem.tsx";
import { SiteForm } from "../../../../components/site-form.tsx";
import { isUuid } from "../../../../lib/ids.ts";
import {
  BUSINESS_KINDS,
  CLIENT_STATUSES,
  labelOf,
} from "../../../../lib/labels.ts";
import { requireMember } from "../../../../lib/member.ts";
import { shown, teamServices } from "../../../../lib/services.ts";
import styles from "../clients.module.css";

import { createSite } from "./actions.ts";

export const metadata = { title: "Client" };

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export default async function ClientPage({
  params,
}: {
  readonly params: Promise<{ readonly clientId: string }>;
}) {
  const gate = await requireMember();
  if (!gate.ok) return <Problem failure={gate.failure} retry={gate.path} />;
  const { clientId } = await params;
  if (!isUuid(clientId)) notFound();
  const services = await teamServices();
  const [found, intake] = await Promise.all([
    services.getClient(clientId),
    services.getIntake(clientId),
  ]);
  for (const outcome of [found, intake]) {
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
  if (!found.ok || !intake.ok) return null;
  const client = found.data;
  const { current, missing } = intake.data;
  const state =
    current === null
      ? "Not started"
      : intake.data.complete
        ? "Complete"
        : `Draft: ${String(missing.length)} ${missing.length === 1 ? "fact" : "facts"} missing`;

  return (
    <section aria-labelledby="client-title">
      <h1 id="client-title">{client.name}</h1>
      <dl className={styles.details}>
        <dt>Kind</dt>
        <dd>{labelOf(BUSINESS_KINDS, client.business_kind)}</dd>
        <dt>Status</dt>
        <dd>{labelOf(CLIENT_STATUSES, client.status)}</dd>
        <dt>Contact</dt>
        <dd>{client.contact_name ?? "Not given"}</dd>
        <dt>Contact&apos;s email</dt>
        <dd>{client.email ?? "Not given"}</dd>
        <dt>Contact&apos;s phone</dt>
        <dd>{client.phone ?? "Not given"}</dd>
        {client.notes === null ? null : (
          <>
            <dt>Notes</dt>
            <dd className={styles.notes}>{client.notes}</dd>
          </>
        )}
      </dl>

      <section aria-labelledby="intake-title" className={styles.section}>
        <h2 id="intake-title">Intake</h2>
        <p>
          <strong>{state}</strong>
          {current === null
            ? null
            : `. Version ${String(current.number)}, saved ${WHEN.format(new Date(current.saved_at))} UTC.`}
        </p>
        {current === null || missing.length === 0 ? null : (
          <>
            <p>Still needed before it&apos;s complete:</p>
            <ul className={styles.gaps}>
              {missing.map((gap) => (
                <li key={gap.field}>{gap.label}</li>
              ))}
            </ul>
          </>
        )}
        <div className={styles.actions}>
          {client.status === "archived" ? null : (
            <Link
              href={`/clients/${clientId}/intake/edit`}
              className={styles.action}
            >
              {current === null ? "Fill in the intake" : "Continue the intake"}
            </Link>
          )}
          {current === null ? null : (
            <Link
              href={`/clients/${clientId}/intake`}
              className={styles.secondary}
            >
              View the intake
            </Link>
          )}
        </div>
      </section>

      <section aria-labelledby="sites-title" className={styles.section}>
        <h2 id="sites-title">Sites</h2>
        {client.sites.length === 0 ? (
          <p>No sites yet.</p>
        ) : (
          <ul className={styles.gaps}>
            {client.sites.map((site) => (
              <li key={site.id}>
                <Link href={`/sites/${site.id}`}>{site.name}</Link>
                {site.current_version_id === null ? " (no version yet)" : null}
              </li>
            ))}
          </ul>
        )}
        {client.status === "archived" ? null : (
          <SiteForm clientId={clientId} action={createSite} />
        )}
      </section>

      <p className={styles.section}>
        <Link href="/clients">All clients</Link>
      </p>
    </section>
  );
}
