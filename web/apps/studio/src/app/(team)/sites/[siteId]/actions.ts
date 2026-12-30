"use server";

/**
 * The site file form's action: saves a JSON file chosen from disk as the
 * site's new version, through the API, which checks it. A stopgap until
 * generation and editing save versions themselves.
 *
 * The save names the version the page was showing. If someone has saved
 * since, the API refuses it and nothing is saved. Either way the page is
 * drawn again, so its preview shows the site's current version.
 *
 * Like every action: `requireMember()` first, every field bounded before it
 * goes anywhere, and nothing in the file or the note is ever logged.
 */
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";

import { readText } from "../../../../lib/forms.ts";
import { isUuid } from "../../../../lib/ids.ts";
import { requireMember } from "../../../../lib/member.ts";
import { shown, teamServices } from "../../../../lib/services.ts";
import { issuesFrom, readVersionForm } from "../../../../lib/site-forms.ts";
import type { VersionFormState } from "../../../../lib/site-forms.ts";

export async function saveVersion(
  _previous: VersionFormState,
  form: FormData,
): Promise<VersionFormState> {
  const gate = await requireMember();
  if (!gate.ok) return { note: "", errors: {}, failure: gate.failure };
  const siteId = readText(form, "site_id", 36).value;
  // Only a tampered form gets this wrong.
  if (!isUuid(siteId)) notFound();
  const read = await readVersionForm(form);
  if (!read.ok) return read.state;
  const { save } = read;
  const note = save.note ?? "";
  const outcome = await (
    await teamServices()
  ).saveSiteVersion(siteId, {
    base_version_id: save.baseVersionId,
    // JSON parsed from the file; the API checks every value in it.
    site_file: save.siteFile,
    note: save.note,
  });
  if (outcome.ok) {
    revalidatePath(`/sites/${siteId}`);
    return { note: "", errors: {}, saved: outcome.data.number };
  }
  const { failure } = outcome;
  const problem = failure.kind === "problem" ? failure.problem : undefined;
  if (problem?.code === "site.not_found") notFound();
  if (problem?.code === "site_version.conflict") {
    revalidatePath(`/sites/${siteId}`);
    return { note, errors: {}, conflict: true };
  }
  if (problem?.code === "site_file.invalid") {
    const errors = problem.errors ?? [];
    return {
      note,
      errors: { site_file: "The site file has problems, so it wasn't saved." },
      issues: issuesFrom(errors),
      issueCount: errors.length,
    };
  }
  if (problem?.code === "client.archived") {
    return {
      note,
      errors: {
        site_file: "This site's client is archived: nothing can be saved.",
      },
    };
  }
  return { note, errors: {}, failure: await shown(failure, gate.path) };
}
