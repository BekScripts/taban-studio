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
import { ConflictPanel, ErrorSummary } from "./save-panels.tsx";
import editor from "./site-editor.module.css";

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
