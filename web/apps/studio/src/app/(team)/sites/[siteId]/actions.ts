"use server";

/**
 * The site page's actions.
 *
 * `saveContent` saves one part of the site from the content editor (ADR
 * 0029): it reads the post on top of the version the form was opened from,
 * and sends the whole site file as the next version. An add, remove or move
 * changes the form only, and saves nothing.
 *
 * `saveVersion` saves a JSON file chosen from disk as the site's new
 * version, the stopgap from before the editor.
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
import { readPost, siteToSave } from "../../../../lib/site-editor/editor.ts";
import {
  changedState,
  editorState,
  openState,
  partFor,
  siteFileOf,
} from "../../../../lib/site-editor/state.ts";
import type { EditorState } from "../../../../lib/site-editor/state.ts";
import { issuesFrom, readVersionForm } from "../../../../lib/site-forms.ts";
import type { VersionFormState } from "../../../../lib/site-forms.ts";

/** The longest part key: `page:` and a page's slug. */
const PART_MAX = 80;
/** The longest intent: a verb and a path into the site file. */
const INTENT_MAX = 200;

export async function saveContent(
  previous: EditorState,
  form: FormData,
): Promise<EditorState> {
  const gate = await requireMember();
  if (!gate.ok) return { ...previous, failure: gate.failure };
  const siteId = readText(form, "site_id", 36).value;
  const opened = readText(form, "base_version_id", 36).value;
  const intent = readText(form, "intent", INTENT_MAX).value;
  const base =
    intent === "overwrite"
      ? readText(form, "overwrite_base", 36).value
      : opened;
  // Only a tampered form gets these wrong.
  if (!isUuid(siteId) || !isUuid(opened) || !isUuid(base)) notFound();
  const services = await teamServices();

  // The fields were drawn from the opened version: read them on top of it.
  const version = await services.getSiteVersion(siteId, opened);
  if (!version.ok) {
    const { failure } = version;
    if (failure.kind === "problem") notFound();
    return { ...previous, failure: await shown(failure, gate.path) };
  }
  const site = siteFileOf(version.data.site_file);
  const part =
    site === undefined
      ? undefined
      : partFor(site, readText(form, "part", PART_MAX).value);
  if (site === undefined || part === undefined) notFound();

  const post = readPost(part, site, form, intent);
  if (post.kind === "unknown") notFound();
  if (post.kind === "changed") return changedState(site, part, opened, post);
  if (post.errors.size > 0) {
    return editorState(site, part, opened, post.draft, post.errors);
  }

  const outcome = await services.saveSiteVersion(siteId, {
    base_version_id: base,
    // Built only from the opened version and names the schema declares;
    // the API checks every value in it.
    site_file: siteToSave(site, part, post.draft),
    note: `Edited ${part.label}`,
  });
  if (outcome.ok) {
    revalidatePath(`/sites/${siteId}`);
    const saved = siteFileOf(outcome.data.site_file);
    const next = saved === undefined ? undefined : partFor(saved, part.key);
    return {
      ...(saved === undefined || next === undefined
        ? editorState(site, part, outcome.data.id, post.draft)
        : openState(saved, next, outcome.data.id)),
      saved: outcome.data.number,
    };
  }
  const { failure } = outcome;
  const problem = failure.kind === "problem" ? failure.problem : undefined;
  const typed = (apiErrors = problem?.errors ?? []) =>
    editorState(site, part, opened, post.draft, new Map(), apiErrors);
  if (problem?.code === "site.not_found") notFound();
  if (problem?.code === "site_version.conflict") {
    revalidatePath(`/sites/${siteId}`);
    const current = await services.getSite(siteId);
    const newest = current.ok ? current.data.current_version : null;
    if (newest === null) {
      return { ...typed(), failure: await shown(failure, gate.path) };
    }
    return {
      ...typed(),
      conflict: {
        id: newest.id,
        number: newest.number,
        savedAt: newest.saved_at,
      },
    };
  }
  if (
    problem?.code === "site_file.invalid" ||
    problem?.code === "request.invalid"
  ) {
    return typed();
  }
  if (problem?.code === "client.archived") {
    return {
      ...typed([]),
      elsewhere: ["This site's client is archived: nothing can be saved."],
    };
  }
  return { ...typed([]), failure: await shown(failure, gate.path) };
}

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
