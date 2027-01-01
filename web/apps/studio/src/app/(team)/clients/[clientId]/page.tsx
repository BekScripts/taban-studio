/**
 * `/clients/[clientId]`: a client, its sites, and where its intake stands:
 * none yet, a draft with what is missing, or complete. The next step at the
 * top is worked out from those facts alone. A new site is added here, and
 * opens its own page.
 */
import type { ClientDetail, IntakeDetail } from "@taban/services";
import Link from "next/link";
import { notFound } from "next/navigation";

import button from "../../../../components/button.module.css";
import { Empty } from "../../../../components/empty.tsx";
import { Problem } from "../../../../components/problem.tsx";
import { SiteForm } from "../../../../components/site-form.tsx";
import { isUuid } from "../../../../lib/ids.ts";
import {
  BUSINESS_KINDS,
  CLIENT_STATUSES,
  labelOf,
} from "../../../../lib/labels.ts";
import { requireMember } from "../../../../lib/member.ts";
import type { ShownFailure } from "../../../../lib/respond.ts";
import { shown, teamServices } from "../../../../lib/services.ts";
import shared from "../clients.module.css";

import { createSite } from "./actions.ts";
import styles from "./client.module.css";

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
  const { clientId } = await params;
  const postTo = `/clients/${clientId}`;
  /** The new-site form only if it holds this post's answer: see `unloaded.tsx`. */
  const unloaded = (failure: ShownFailure) => {
    const problem = <Problem failure={failure} retry={gate.path} />;
    return isUuid(clientId) ? (
      <SiteForm
        clientId={clientId}
        action={createSite}
        postTo={postTo}
        unloaded={{ title: "New site", problem }}
      />
    ) : (
      problem
    );
  };
  if (!gate.ok) return unloaded(gate.failure);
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
    return unloaded(await shown(failure, gate.path));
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

  const archived = client.status === "archived";
  const next = nextStep(client, intake.data);

  return (
    <section aria-labelledby="client-title">
      <nav aria-label="Breadcrumb">
        <ol className={shared.crumbs}>
          <li>
            <Link href="/clients">Clients</Link>
          </li>
        </ol>
      </nav>
      <div className={styles.head}>
        <div>
          <h1 id="client-title">{client.name}</h1>
          <p className={styles.facts}>
            {`${labelOf(BUSINESS_KINDS, client.business_kind)} · ${labelOf(CLIENT_STATUSES, client.status)}`}
          </p>
        </div>
        {next === undefined ? null : (
          <div className={styles.next}>
            <p id="next-step">Next step</p>
            {next.href.startsWith("#") ? (
              // A plain link: the browser itself moves the focus to the field.
              <a
                href={next.href}
                className={button.primary}
                aria-describedby="next-step"
              >
                {next.label}
              </a>
            ) : (
              <Link
                href={next.href}
                className={button.primary}
                aria-describedby="next-step"
              >
                {next.label}
              </Link>
            )}
          </div>
        )}
      </div>

      <div className={styles.overview}>
        <div>
          <section aria-labelledby="intake-title" className={styles.section}>
            <h2 id="intake-title">Intake</h2>
            <p className={styles.state}>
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
              {archived ? null : (
                <Link
                  href={`/clients/${clientId}/intake/edit`}
                  className={button.secondary}
                >
                  {current === null
                    ? "Fill in the intake"
                    : "Continue the intake"}
                </Link>
              )}
              {current === null ? null : (
                <Link
                  href={`/clients/${clientId}/intake`}
                  className={button.quiet}
                >
                  View the intake
                </Link>
              )}
            </div>
          </section>

          <section aria-labelledby="sites-title" className={styles.section}>
            <h2 id="sites-title">Sites</h2>
            {client.sites.length === 0 ? (
              <Empty words="No sites yet." />
            ) : (
              <ul className={styles.sites}>
                {client.sites.map((site) => (
                  <li key={site.id}>
                    <Link href={`/sites/${site.id}`}>{site.name}</Link>
                    {site.current_version_id === null
                      ? " (no version yet)"
                      : null}
                  </li>
                ))}
              </ul>
            )}
            {archived ? null : (
              <SiteForm
                clientId={clientId}
                action={createSite}
                className={styles.newSite}
                postTo={postTo}
              />
            )}
          </section>
        </div>

        <section aria-labelledby="details-title" className={styles.details}>
          <h2 id="details-title">Details</h2>
          <dl>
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
        </section>
      </div>
    </section>
  );
}

/**
 * What to do next for a client, from what the page has loaded: a label, and a
 * link to a page that exists or to the form on this one. An archived client
 * has none. With several sites, it opens the first one listed.
 */
function nextStep(
  client: ClientDetail,
  intake: IntakeDetail,
): { readonly label: string; readonly href: string } | undefined {
  if (client.status === "archived") return undefined;
  const edit = `/clients/${client.id}/intake/edit`;
  if (intake.current === null)
    return { label: "Fill in the intake", href: edit };
  if (!intake.complete) return { label: "Continue the intake", href: edit };
  const [site] = client.sites;
  if (site === undefined) return { label: "Add a site", href: "#site-name" };
  return { label: `Open ${site.name}`, href: `/sites/${site.id}` };
}
