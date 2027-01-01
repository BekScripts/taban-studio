"use server";

/**
 * The new-site form's action, on a client's page. Posted with or without
 * JavaScript; a new site opens its own page, and a refused name comes back
 * as typed.
 *
 * Like every action: `requireMember()` first, every field bounded before it
 * goes anywhere, and nothing typed is ever logged.
 */
import { notFound, redirect } from "next/navigation";

import { readText } from "../../../../lib/forms.ts";
import { isUuid } from "../../../../lib/ids.ts";
import { requireMember } from "../../../../lib/member.ts";
import { safeNext } from "../../../../lib/safe-next.ts";
import { shown, teamServices } from "../../../../lib/services.ts";
import { readSiteForm } from "../../../../lib/site-forms.ts";
import type { SiteFormState } from "../../../../lib/site-forms.ts";

export async function createSite(
  _previous: SiteFormState,
  form: FormData,
): Promise<SiteFormState> {
  const gate = await requireMember();
  const read = readSiteForm(form);
  if (!gate.ok) {
    const { name } = read.ok ? read : read.state;
    return { name, failure: gate.failure };
  }
  const clientId = readText(form, "client_id", 36).value;
  // Only a tampered form gets this wrong.
  if (!isUuid(clientId)) notFound();
  if (!read.ok) return read.state;
  const outcome = await (
    await teamServices()
  ).createSite(clientId, { name: read.name });
  if (outcome.ok) redirect(safeNext(`/sites/${outcome.data.id}`));
  const { failure } = outcome;
  const code = failure.kind === "problem" ? failure.problem.code : undefined;
  if (code === "client.not_found") notFound();
  if (code === "client.archived") {
    return {
      name: read.name,
      error: "This client is archived, so it can't have a new site.",
    };
  }
  if (code === "request.invalid")
    return { name: read.name, error: "Give the site a shorter name." };
  return { name: read.name, failure: await shown(failure, gate.path) };
}
