"use server";

/**
 * The intake form's action. Posted with or without JavaScript; React renders
 * the page again with what this returns.
 *
 * A save names the version the form was opened on. If someone has saved
 * since, the API refuses it and this hands back everything typed, with who
 * saved when, and a way to save it as the newest version on purpose. A save
 * that works hands back the form at the new version.
 *
 * Nothing here redirects after a save. React matches an action's answer to
 * the form that posted it; the form stays the same form, so a refused save
 * can never be lost to a fresh page.
 *
 * Like every action: `requireMember()` first, every field bounded before it
 * goes anywhere, and nothing typed is ever logged.
 */
import { notFound } from "next/navigation";

import { readText } from "../../../../../../lib/forms.ts";
import { isUuid } from "../../../../../../lib/ids.ts";
import {
  intakeErrorsFrom,
  intakeToValues,
  readIntakeForm,
  rowsFor,
} from "../../../../../../lib/intake-form.ts";
import type { IntakeFormState } from "../../../../../../lib/intake-form.ts";
import { requireMember } from "../../../../../../lib/member.ts";
import { shown, teamServices } from "../../../../../../lib/services.ts";

export async function saveIntake(
  _previous: IntakeFormState,
  form: FormData,
): Promise<IntakeFormState> {
  const gate = await requireMember();
  if (!gate.ok) return asSent(form, gate.failure);
  const clientId = readText(form, "client_id", 36).value;
  const intent = readText(form, "intent", 10).value;
  const opened = readText(form, "base_version_id", 36).value;
  const base =
    intent === "overwrite"
      ? readText(form, "overwrite_base", 36).value
      : opened;
  // Only a tampered form gets these wrong.
  if (
    !isUuid(clientId) ||
    (base !== "" && !isUuid(base)) ||
    (opened !== "" && !isUuid(opened))
  ) {
    notFound();
  }
  const read = readIntakeForm(form);
  if (!read.ok) return read.state;
  const { values, rows } = read;
  const services = await teamServices();
  const outcome = await services.saveIntake(clientId, {
    base_version_id: base === "" ? null : base,
    intake: read.intake,
  });
  if (outcome.ok && outcome.data.current !== null) {
    const { current, missing } = outcome.data;
    return {
      values: intakeToValues(current.intake),
      errors: {},
      rows: rowsFor(current.intake, intent === "more"),
      base: current.id,
      saved: { number: current.number, missing: missing.length },
    };
  }
  if (outcome.ok) return { values, errors: {}, rows, base: opened };
  const { failure } = outcome;
  if (
    failure.kind === "problem" &&
    failure.problem.code === "intake.conflict"
  ) {
    const now = await services.getIntake(clientId);
    const current = now.ok ? now.data.current : null;
    if (current !== null) {
      return {
        values,
        errors: {},
        rows,
        base: opened,
        conflict: {
          id: current.id,
          number: current.number,
          savedAt: current.saved_at,
        },
      };
    }
  }
  if (
    failure.kind === "problem" &&
    failure.problem.code === "request.invalid"
  ) {
    const errors = intakeErrorsFrom(failure.problem.errors ?? []);
    if (Object.keys(errors).length > 0) {
      return { values, errors, rows, base: opened };
    }
  }
  return {
    values,
    errors: {},
    rows,
    base: opened,
    failure: await shown(failure, gate.path),
  };
}

/** The form as it was sent, when membership couldn't be checked. */
function asSent(
  form: FormData,
  failure: NonNullable<IntakeFormState["failure"]>,
): IntakeFormState {
  const read = readIntakeForm(form);
  const { values, rows } = read.ok ? read : read.state;
  const base = readText(form, "base_version_id", 36).value;
  return {
    values,
    errors: {},
    rows,
    base: isUuid(base) ? base : "",
    failure,
  };
}
