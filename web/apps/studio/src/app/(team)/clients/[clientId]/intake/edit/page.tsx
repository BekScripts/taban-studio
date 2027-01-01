/**
 * `/clients/[clientId]/intake/edit`: fill in or change a client's intake.
 *
 * Opens on the current version, or, before the first save, with only the
 * client's name and kind filled in. After each save the action hands the
 * form back at the new version. An archived client's intake can't change:
 * the page says so and links to the read-only view.
 */
import Link from "next/link";
import { notFound } from "next/navigation";

import button from "../../../../../../components/button.module.css";
import { IntakeForm } from "../../../../../../components/intake-form.tsx";
import { Problem } from "../../../../../../components/problem.tsx";
import { isUuid } from "../../../../../../lib/ids.ts";
import {
  UNOPENED_INTAKE,
  firstValues,
  intakeToValues,
  rowsFor,
} from "../../../../../../lib/intake-form.ts";
import { requireMember } from "../../../../../../lib/member.ts";
import type { ShownFailure } from "../../../../../../lib/respond.ts";
import { shown, teamServices } from "../../../../../../lib/services.ts";

import shared from "../../../clients.module.css";

import { saveIntake } from "./actions.ts";

export const metadata = { title: "Edit intake" };

export default async function EditIntakePage({
  params,
}: {
  readonly params: Promise<{ readonly clientId: string }>;
}) {
  const gate = await requireMember();
  const { clientId } = await params;
  const postTo = `/clients/${clientId}/intake/edit`;
  /** The form only if it holds this post's answer: see `unloaded.tsx`. */
  const unloaded = (failure: ShownFailure) => {
    const problem = <Problem failure={failure} retry={gate.path} />;
    return isUuid(clientId) ? (
      <IntakeForm
        action={saveIntake}
        initial={UNOPENED_INTAKE}
        clientId={clientId}
        version={undefined}
        postTo={postTo}
        unloaded={{ title: "Intake", problem }}
      />
    ) : (
      problem
    );
  };
  if (!gate.ok) return unloaded(gate.failure);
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
    return unloaded(await shown(failure, gate.path));
  }
  if (!found.ok || !detail.ok) return null;
  const client = found.data;
  const current = detail.data.current;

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

  if (client.status === "archived") {
    return (
      <section aria-labelledby="intake-title">
        {crumbs}
        <h1 id="intake-title">Intake: {client.name}</h1>
        <p>This client is archived, so its intake can&apos;t change.</p>
        <p>
          <Link
            href={`/clients/${clientId}/intake`}
            className={button.secondary}
          >
            View the intake
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="intake-title">
      {crumbs}
      <h1 id="intake-title">Intake: {client.name}</h1>
      <IntakeForm
        action={saveIntake}
        initial={{
          values:
            current === null
              ? firstValues(client)
              : intakeToValues(current.intake),
          errors: {},
          rows: rowsFor(current?.intake, false),
          base: current?.id ?? "",
        }}
        clientId={clientId}
        version={current?.number ?? null}
        postTo={postTo}
      />
    </section>
  );
}
