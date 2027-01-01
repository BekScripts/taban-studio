"use server";

/**
 * The site page's actions.
 *
 * `saveContent` saves one part of the site from the content editor (ADR
 * 0029): it reads the post on top of the version the form was opened from,
 * and sends the whole site file as the next version. An add, remove or move
 * changes the form only, and saves nothing.
 *
 * `saveStructure` saves one structure part (#36): the Look, the Main button,
 * or a page's section list. Like the content editor, a move, add, remove or
 * a choice in the colour panel changes the form only; Save writes one
 * version. A new look is checked with the API first, and one that doesn't
 * read well is shown as a choice, never saved or changed silently.
 *
 * `saveVersion` saves a JSON file chosen from disk as the site's new
 * version, the stopgap from before the editor.
 *
 * The save names the version the page was showing. If someone has saved
 * since, the API refuses it and nothing is saved. Either way the page is
 * drawn again, so its preview shows the site's current version.
 *
 * The two editors' actions never read the state React posts back to them, and
 * keep what a form is drawn from out of it: see `lib/answer.ts`.
 *
 * Like every action: `requireMember()` first, every field bounded before it
 * goes anywhere, and nothing in the file or the note is ever logged.
 */
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";

import { drawingOf, postedOf, withScripts } from "../../../../lib/answer.ts";
import type { PartState, Posted } from "../../../../lib/answer.ts";
import {
  PART_MAX,
  contentAsSent,
  structureAsSent,
} from "../../../../lib/as-sent.ts";
import { isUnkept, readText } from "../../../../lib/forms.ts";
import type { Unkept } from "../../../../lib/forms.ts";
import { handDrawing } from "../../../../lib/handed.ts";
import { isUuid } from "../../../../lib/ids.ts";
import { requireMember } from "../../../../lib/member.ts";
import type { Gate } from "../../../../lib/member.ts";
import { withOpened } from "../../../../lib/opened.ts";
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
import type { ShownFailure } from "../../../../lib/respond.ts";
import { ACTIONS } from "../../../../lib/structure/catalogue.ts";
import {
  actionOf,
  readAction,
  siteWithAction,
} from "../../../../lib/structure/action.ts";
import {
  applyChoice,
  contrastQuestion,
  lookNote,
  lookOf,
  passes,
  readLook,
  siteWithLook,
} from "../../../../lib/structure/look.ts";
import {
  changeRows,
  checkRows,
  readAddition,
  readListIntent,
  readRows,
  sectionsNote,
  sectionsToSave,
  withSections,
} from "../../../../lib/structure/sections.ts";
import {
  actionState,
  lookState,
  openStructure,
  sectionsState,
  structurePartFor,
} from "../../../../lib/structure/state.ts";
import type { StructureState } from "../../../../lib/structure/state.ts";
import type { LocatedError } from "../../../../lib/site-editor/errors.ts";
import type { JsonObject } from "../../../../lib/site-editor/schema.ts";
import type { Services } from "@taban/services";
import {
  NOTE_MAX,
  issuesFrom,
  readVersionForm,
} from "../../../../lib/site-forms.ts";
import type { VersionFormState } from "../../../../lib/site-forms.ts";

/** The longest intent: a verb and a path into the site file. */
const INTENT_MAX = 200;

/**
 * An answer as it travels (`lib/answer.ts`): whole in the reply to the page's
 * script, or, with JavaScript off, its short half, with the drawing handed to
 * the page this request draws.
 */
async function answerTo<State extends PartState>(
  form: FormData,
  gate: Gate,
  answer: State | Unkept,
): Promise<State | Posted | Unkept> {
  if (isUnkept(answer) || withScripts(form)) return answer;
  await handDrawing({
    member: gate.ok ? gate.member.user_id : null,
    site: readText(form, "site_id", 36).value,
    part: answer.part,
    base: answer.base,
    drawing: drawingOf(answer),
  });
  return { ...postedOf(answer), answered: true };
}

export async function saveContent(
  _previous: unknown,
  form: FormData,
): Promise<EditorState | Posted | Unkept> {
  const gate = await requireMember();
  return answerTo(form, gate, await contentAnswer(form, gate));
}

async function contentAnswer(
  form: FormData,
  gate: Gate,
): Promise<EditorState | Unkept> {
  const sent = { form, path: gate.path };
  if (!gate.ok) return contentAsSent(sent, gate.failure);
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
    return contentAsSent(sent, await shown(failure, gate.path));
  }
  const site = siteFileOf(version.data.site_file);
  const part =
    site === undefined
      ? undefined
      : partFor(site, readText(form, "part", PART_MAX).value);
  if (site === undefined || part === undefined) notFound();

  /** An answer with the version its form is to carry: see `opened.ts`. */
  const drawn = (state: EditorState) => withOpened(state, siteId, site, form);

  const post = readPost(part, site, form, intent);
  if (post.kind === "unknown") notFound();
  if (post.kind === "changed")
    return drawn(changedState(site, part, opened, post));
  if (post.errors.size > 0) {
    return drawn(editorState(site, part, opened, post.draft, post.errors));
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
    drawn(editorState(site, part, opened, post.draft, new Map(), apiErrors));
  if (problem?.code === "site.not_found") notFound();
  if (problem?.code === "site_version.conflict") {
    const current = await services.getSite(siteId);
    const newest = current.ok ? current.data.current_version : null;
    if (newest === null) {
      return { ...typed(), failure: await shown(failure, gate.path) };
    }
    // Only now: drawn again with the API down, the page would lose the form.
    revalidatePath(`/sites/${siteId}`);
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

/** The look intents that change the form, not the file. */
const LOOK_CHOICES: ReadonlySet<string> = new Set([
  "use-shade",
  "use-as-accent",
  "remove-primary",
  "keep-old-theme",
  "pick-palette",
]);

export async function saveStructure(
  _previous: unknown,
  form: FormData,
): Promise<StructureState | Posted | Unkept> {
  const gate = await requireMember();
  return answerTo(form, gate, await structureAnswer(form, gate));
}

async function structureAnswer(
  form: FormData,
  gate: Gate,
): Promise<StructureState | Unkept> {
  const sent = { form, path: gate.path };
  if (!gate.ok) return structureAsSent(sent, gate.failure);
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

  // The form was drawn from the opened version: read it on top of that.
  const version = await services.getSiteVersion(siteId, opened);
  if (!version.ok) {
    const { failure } = version;
    if (failure.kind === "problem") notFound();
    return structureAsSent(sent, await shown(failure, gate.path));
  }
  const site = siteFileOf(version.data.site_file);
  const part =
    site === undefined
      ? undefined
      : structurePartFor(site, readText(form, "part", PART_MAX).value);
  if (site === undefined || part === undefined) notFound();

  /** An answer with the version its form is to carry: see `opened.ts`. */
  const drawn = (state: StructureState) =>
    withOpened(state, siteId, site, form);

  /** Saves the file, and draws the outcome with `again` for a refusal. */
  const save = async (
    file: JsonObject,
    note: string,
    again: (apiErrors?: readonly LocatedError[]) => StructureState,
  ): Promise<StructureState> => {
    const outcome = await services.saveSiteVersion(siteId, {
      base_version_id: base,
      // Built only from the opened version and the catalogue's values; the
      // API checks every value in it.
      site_file: file,
      note,
    });
    if (outcome.ok) {
      revalidatePath(`/sites/${siteId}`);
      const saved = siteFileOf(outcome.data.site_file);
      const next =
        saved === undefined ? undefined : structurePartFor(saved, part.key);
      return {
        ...(saved === undefined || next === undefined
          ? again()
          : openStructure(saved, next, outcome.data.id)),
        saved: outcome.data.number,
      };
    }
    return refused(services, siteId, outcome.failure, gate.path, again);
  };

  switch (part.kind) {
    case "look": {
      const read = readLook(form);
      const saved = lookOf(site);
      const known =
        intent === "" ||
        intent === "save" ||
        intent === "overwrite" ||
        intent === "refresh" ||
        LOOK_CHOICES.has(intent);
      if (!known) notFound();
      const draw = (
        values = read.values,
        apiErrors: readonly LocatedError[] = [],
        answer?: Parameters<typeof lookState>[6],
      ) =>
        drawn(
          lookState(site, part, opened, values, read.errors, apiErrors, answer),
        );
      if (read.errors.size > 0) return draw();
      if (intent === "refresh") {
        return {
          ...draw(),
          status:
            "Showing the palettes made for this theme. Nothing is saved until you press Save.",
        };
      }
      const asked = await services.checkThemeContrast(
        contrastQuestion(read.values),
      );
      if (!asked.ok) {
        return { ...draw(), failure: await shown(asked.failure, gate.path) };
      }
      if (LOOK_CHOICES.has(intent)) {
        const chosen = applyChoice(
          intent,
          read.values,
          asked.data,
          saved,
          readText(form, "pick_palette", 32).value,
        );
        if (chosen === undefined) notFound();
        const again = await services.checkThemeContrast(
          contrastQuestion(chosen.values),
        );
        if (!again.ok) {
          return {
            ...draw(chosen.values),
            failure: await shown(again.failure, gate.path),
          };
        }
        return {
          ...draw(
            chosen.values,
            [],
            passes(again.data) ? undefined : again.data,
          ),
          status: `${chosen.status} Nothing is saved until you press Save.`,
        };
      }
      // Nothing is saved, and nothing changed, until the team chooses.
      if (!passes(asked.data)) return draw(read.values, [], asked.data);
      return save(
        siteWithLook(site, read.values),
        lookNote(site, read.values),
        (errors) => draw(read.values, errors),
      );
    }
    case "action": {
      if (intent !== "" && intent !== "save" && intent !== "overwrite")
        notFound();
      const read = readAction(site, form);
      const draw = (apiErrors: readonly LocatedError[] = []) =>
        drawn(
          actionState(site, part, opened, read.value, read.error, apiErrors),
        );
      if (read.error !== undefined) return draw();
      const label = ACTIONS.find((action) => action.id === read.value)?.label;
      return save(
        siteWithAction(site, read.value),
        actionOf(site) === read.value
          ? "Saved the main button"
          : `Changed the main button to ${label ?? read.value}`,
        draw,
      );
    }
    case "sections": {
      const { page } = part;
      const read = readRows(site, page, form);
      if (read === undefined) notFound();
      const wanted = readListIntent(intent, page, read.rows.length);
      if (wanted === undefined) notFound();
      if (wanted.kind !== "save" && wanted.kind !== "overwrite") {
        const change = changeRows(site, page, read.rows, wanted, form);
        if (change === undefined) notFound();
        if ("error" in change) {
          return drawn(
            sectionsState(
              site,
              part,
              opened,
              read.rows,
              new Map([[change.error.path, change.error.message]]),
            ),
          );
        }
        return {
          ...drawn(
            sectionsState(site, part, opened, change.rows, new Map(), [], {
              ...(change.confirm !== undefined && { confirm: change.confirm }),
              ...(change.focus !== undefined && { focus: change.focus }),
            }),
          ),
          status: change.status,
        };
      }
      const errors = new Map([
        ...read.errors,
        ...checkRows(site, page, read.rows),
      ]);
      const draw = (apiErrors: readonly LocatedError[] = []) =>
        drawn(
          sectionsState(site, part, opened, read.rows, errors, apiErrors, {
            add: readAddition(form),
          }),
        );
      if (errors.size > 0) return draw();
      return save(
        withSections(site, page, sectionsToSave(site, page, read.rows)),
        sectionsNote(site, page, read.rows),
        draw,
      );
    }
  }
}

/**
 * A structure save the API refused: someone else's save (the conflict
 * panel), the file's problems on their fields, or a failure to show.
 */
async function refused(
  services: Services,
  siteId: string,
  failure: Parameters<typeof shown>[0],
  path: string,
  again: (apiErrors?: readonly LocatedError[]) => StructureState,
): Promise<StructureState> {
  const problem = failure.kind === "problem" ? failure.problem : undefined;
  if (problem?.code === "site.not_found") notFound();
  if (problem?.code === "site_version.conflict") {
    const current = await services.getSite(siteId);
    const newest = current.ok ? current.data.current_version : null;
    if (newest === null) {
      return { ...again(), failure: await shown(failure, path) };
    }
    // Only now: drawn again with the API down, the page would lose the form.
    revalidatePath(`/sites/${siteId}`);
    return {
      ...again(),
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
    return again(problem.errors ?? []);
  }
  if (problem?.code === "client.archived") {
    return {
      ...again(),
      elsewhere: ["This site's client is archived: nothing can be saved."],
    };
  }
  const failed: ShownFailure = await shown(failure, path);
  return { ...again(), failure: failed };
}

export async function saveVersion(
  _previous: VersionFormState,
  form: FormData,
): Promise<VersionFormState> {
  const gate = await requireMember();
  const base = readText(form, "base_version_id", 36).value;
  const based = isUuid(base) ? { base } : {};
  if (!gate.ok) {
    const note = readText(form, "note", NOTE_MAX).value;
    return { note, errors: {}, ...based, failure: gate.failure };
  }
  const siteId = readText(form, "site_id", 36).value;
  // Only a tampered form gets this wrong.
  if (!isUuid(siteId)) notFound();
  const read = await readVersionForm(form);
  if (!read.ok) return { ...read.state, ...based };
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
  return {
    note,
    errors: {},
    ...based,
    failure: await shown(failure, gate.path),
  };
}
