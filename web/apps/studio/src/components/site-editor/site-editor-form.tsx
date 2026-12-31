"use client";

/**
 * The content editor's form: one part of a site, drawn from the form
 * description the server built from the site file's schema (ADR 0029). It
 * posts to a server action through `useActionState`, so it works with
 * JavaScript off, and a refused save comes back with everything typed.
 *
 * Its fields come only from the action's state, never from new props after
 * it mounts: when the page is drawn again for a newer version, what is
 * typed here stays, and saving it is refused as stale rather than mixed in.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useActionState, useEffect, useRef } from "react";

import type { EditorState } from "../../lib/site-editor/state.ts";
import { FormFailure } from "../form-failure.tsx";
import styles from "../form.module.css";

import { Field } from "./controls.tsx";
import editor from "./site-editor.module.css";

const WHEN = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/** One string, so the page's text reads as a sentence without markers. */
function conflictMessage(conflict: NonNullable<EditorState["conflict"]>) {
  const when = WHEN.format(new Date(conflict.savedAt));
  return `Version ${String(conflict.number)} was saved at ${when} UTC, after you opened this form. Nothing you typed has been saved, and it's all still below.`;
}

export interface SiteEditorFormProps {
  readonly action: (
    previous: EditorState,
    form: FormData,
  ) => Promise<EditorState>;
  readonly initial: EditorState;
  readonly siteId: string;
  /** The site's page showing its newest version, for a conflict. */
  readonly newestHref: string;
}

export function SiteEditorForm({
  action,
  initial,
  siteId,
  newestHref,
}: SiteEditorFormProps) {
  const [state, formAction, pending] = useActionState(action, initial);
  const { conflict, failure, errors, elsewhere, saved, status } = state;
  const alert = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (alert.current === null) said.current?.focus();
    else alert.current.focus();
  }, [state]);
  const wrong = errors.length + elsewhere.length;

  return (
    <form action={formAction} className={styles.form} noValidate>
      <input type="hidden" name="site_id" value={siteId} />
      <input type="hidden" name="part" value={state.part} />
      <input type="hidden" name="base_version_id" value={state.base} />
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
        <div
          ref={alert}
          role="alert"
          tabIndex={-1}
          autoFocus
          className={editor.conflict}
          aria-labelledby="conflict-title"
        >
          <h3 id="conflict-title">Someone else saved this site</h3>
          <p>{conflictMessage(conflict)}</p>
          <p>
            <a href={newestHref} target="_blank" rel="noopener">
              Open the newest version in a new tab
            </a>
          </p>
          <input type="hidden" name="overwrite_base" value={conflict.id} />
          <button
            type="submit"
            name="intent"
            value="overwrite"
            className={styles.submit}
            disabled={pending}
          >
            Save mine as the newest version
          </button>
          <p className={styles.hint}>
            Yours replaces theirs, including anything they changed elsewhere in
            the site. Their version stays in the history either way.
          </p>
        </div>
      )}
      {conflict !== undefined || wrong === 0 ? null : (
        <div
          ref={alert}
          role="alert"
          tabIndex={-1}
          autoFocus
          className={styles.summary}
          aria-labelledby="error-summary-title"
        >
          <h3 id="error-summary-title">
            Nothing was saved. Check {wrong === 1 ? "this" : "these"} first
          </h3>
          <ul>
            {errors.map((error) => (
              <li key={error.id}>
                <a href={`#${error.id}`}>
                  {`${error.label}: ${error.message}`}
                </a>
              </li>
            ))}
            {elsewhere.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {saved === undefined ? null : (
        <p ref={said} role="status" tabIndex={-1} className={editor.saved}>
          {`Saved as version ${String(saved)}. The preview shows it.`}
        </p>
      )}
      {status === undefined ? null : (
        <p ref={said} role="status" tabIndex={-1} className={editor.saved}>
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

      <Field control={state.tree} />

      {/* The save bar stays at the bottom of the screen, so a long part can be
          saved from anywhere in it. */}
      <div className={editor.bar}>
        <button
          type="submit"
          name="intent"
          value="save"
          className={styles.submit}
          disabled={pending}
        >
          {`Save ${state.label}`}
        </button>
        {pending ? <span role="status">Saving…</span> : null}
      </div>
    </form>
  );
}
