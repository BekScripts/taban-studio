"use client";

/**
 * The content editor's form: one part of a site, drawn from the form
 * description the server built from the site file's schema (ADR 0029). It
 * posts to a server action through `useActionState`, so it works with
 * JavaScript off, and a refused save comes back with everything typed. The
 * description itself is never posted back (`use-part-form.ts`).
 *
 * Its fields come only from the action's answer, never from new props after
 * it mounts: when the page is drawn again for a newer version, what is
 * typed here stays, and saving it is refused as stale rather than mixed in.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useEffect, useRef } from "react";

import type { Handed, PartAction } from "../../lib/answer.ts";
import type { Unkept } from "../../lib/forms.ts";
import { isUnkept } from "../../lib/forms.ts";
import type { EditorState } from "../../lib/site-editor/state.ts";
import { FormFailure, NotKept } from "../form-failure.tsx";
import styles from "../form.module.css";
import { OpenedField } from "../opened-field.tsx";
import { Answered } from "../select.tsx";
import type { Unloaded } from "../unloaded.tsx";
import { LostPage, UnloadedPage } from "../unloaded.tsx";
import { usePartForm } from "../use-part-form.ts";

import { Field } from "./controls.tsx";
import { ConflictPanel, ErrorSummary, SaveBar } from "./save-panels.tsx";
import editor from "./site-editor.module.css";

export interface SiteEditorFormProps {
  readonly action: PartAction;
  readonly initial: EditorState | Unkept;
  readonly siteId: string;
  /** The site's page showing its newest version, for a conflict. */
  readonly newestHref: string;
  /**
   * This page's address, for a save with JavaScript off. Without it the form
   * posts to the address bar's, and a fragment left there by a link such as
   * "Skip to the form" keeps the browser from focusing the answer.
   */
  readonly postTo?: string;
  /** The version the page opened the form from: see `opened-field.tsx`. */
  readonly opened?: string | undefined;
  /** What this request's action left for the page: see `lib/handed.ts`. */
  readonly handed?: Handed | undefined;
  /** Set when the page couldn't load: see `unloaded.tsx`. */
  readonly unloaded?: Unloaded | undefined;
}

export function SiteEditorForm({
  action,
  initial,
  siteId,
  newestHref,
  postTo,
  opened,
  handed,
  unloaded,
}: SiteEditorFormProps) {
  const { answer, shown, formAction, pending } = usePartForm({
    action,
    initial,
    postTo,
    handed,
  });
  const alert = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alert.current === null) said.current?.focus();
    else alert.current.focus();
  }, [answer]);
  if (shown === undefined || !("tree" in shown)) {
    const { failure } = answer;
    const saved = isUnkept(answer) ? undefined : answer.saved;
    // A page that couldn't load, with no answer for this form.
    if (isUnkept(answer) && failure === undefined)
      return unloaded?.problem ?? null;
    const lost = (
      <NotKept failure={failure} saved={saved} again={postTo} ref={alert} />
    );
    return unloaded === undefined ? (
      lost
    ) : (
      <LostPage title={unloaded.title}>{lost}</LostPage>
    );
  }
  const state: EditorState = shown;
  const { conflict, failure, errors, elsewhere, saved, status } = state;
  const wrong = errors.length + elsewhere.length;

  const form = (
    <form action={formAction} className={styles.form} noValidate>
      <input type="hidden" name="site_id" value={siteId} />
      <input type="hidden" name="part" value={state.part} />
      <input type="hidden" name="base_version_id" value={state.base} />
      <OpenedField siteId={siteId} state={state} opened={opened} />
      {/* Enter in a field presses the form's first submit button: make that a
          plain save, never "save mine over theirs", "add" or "remove". */}
      <button
        type="submit"
        name="intent"
        value="save"
        className={editor.default}
        tabIndex={-1}
        aria-hidden="true"
      >
        Save
      </button>

      {failure === undefined ? null : (
        <FormFailure failure={failure} ref={alert} />
      )}
      {conflict === undefined ? null : (
        <ConflictPanel
          conflict={conflict}
          newestHref={newestHref}
          pending={pending}
          ref={alert}
        />
      )}
      {conflict !== undefined || wrong === 0 ? null : (
        <ErrorSummary errors={errors} elsewhere={elsewhere} ref={alert} />
      )}
      {status === undefined ? null : (
        <p ref={said} role="status" tabIndex={-1} className={editor.status}>
          {status}
        </p>
      )}

      {state.jump.length === 0 ? null : (
        <nav aria-label={`Sections of ${state.label}`} className={editor.jump}>
          <ul>
            {state.jump.map((link) => (
              <li key={link.id}>
                <a href={`#${link.id}`}>{link.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <Answered by={answer}>
        <Field control={state.tree} />
      </Answered>

      <SaveBar
        label={state.label}
        saved={saved}
        conflict={conflict}
        pending={pending}
        ref={said}
      />
    </form>
  );
  return unloaded === undefined ? (
    form
  ) : (
    <UnloadedPage title={unloaded.title} part={state.label}>
      {form}
    </UnloadedPage>
  );
}
