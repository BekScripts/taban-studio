"use server";

/**
 * The new-client form's action. Posted by the form with or without
 * JavaScript; React renders the page again with what this returns.
 *
 * Like every action: `requireMember()` first, every field bounded before it
 * goes anywhere, and nothing typed is ever logged. The proxy has already
 * refused a post from any other origin, and Next.js checks it again against
 * `serverActions.allowedOrigins`.
 */
import { redirect } from "next/navigation";

import {
  clientErrorsFrom,
  readClientForm,
} from "../../../../lib/client-form.ts";
import type { ClientFormState } from "../../../../lib/client-form.ts";
import { requireMember } from "../../../../lib/member.ts";
import { safeNext } from "../../../../lib/safe-next.ts";
import { shown, teamServices } from "../../../../lib/services.ts";

export async function createClient(
  _previous: ClientFormState,
  form: FormData,
): Promise<ClientFormState> {
  const gate = await requireMember();
  const read = readClientForm(form);
  if (!gate.ok) {
    const { values } = read.ok ? read : read.state;
    return { values, errors: {}, failure: gate.failure };
  }
  if (!read.ok) return read.state;
  const outcome = await (await teamServices()).createClient(read.client);
  if (outcome.ok) redirect(safeNext(`/clients/${outcome.data.id}`));
  const { failure } = outcome;
  if (
    failure.kind === "problem" &&
    failure.problem.code === "request.invalid"
  ) {
    const errors = clientErrorsFrom(failure.problem.errors ?? []);
    if (Object.keys(errors).length > 0) return { values: read.values, errors };
  }
  return {
    values: read.values,
    errors: {},
    failure: await shown(failure, gate.path),
  };
}
