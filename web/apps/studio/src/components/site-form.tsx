"use client";

/**
 * The new-site form on a client's page: one field, the site's name. It posts
 * to a server action through `useActionState`, so it works with JavaScript
 * off; a refused name comes back as typed, with its message tied to the
 * field and the focus on it.
 *
 * It holds no token and fetches nothing; the action runs on the server.
 */
import { useActionState, useEffect, useRef } from "react";

import type { SiteFormState } from "../lib/site-forms.ts";
import { EMPTY_SITE_FORM, SITE_NAME_MAX } from "../lib/site-forms.ts";

import button from "./button.module.css";
import styles from "./form.module.css";
import { FormFailure } from "./form-failure.tsx";
import { Working } from "./form-status.tsx";
import type { Unloaded } from "./unloaded.tsx";
import { UnloadedPage } from "./unloaded.tsx";

export function SiteForm({
  clientId,
  action,
  className,
  postTo,
  unloaded,
}: {
  readonly clientId: string;
  readonly action: (
    previous: SiteFormState,
    form: FormData,
  ) => Promise<SiteFormState>;
  /** The page's own layout for the field and its button. */
  readonly className?: string | undefined;
  /** This page's address, for a save with JavaScript off. */
  readonly postTo?: string | undefined;
  /** Set when the page couldn't load: see `unloaded.tsx`. */
  readonly unloaded?: Unloaded | undefined;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_SITE_FORM,
    postTo,
  );
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, [state]);

  if (unloaded !== undefined && state === EMPTY_SITE_FORM)
    return unloaded.problem;
  const form = (
    <form action={formAction} className={className} noValidate>
      {state.failure === undefined ? null : (
        <FormFailure failure={state.failure} ref={alert} />
      )}
      <input type="hidden" name="client_id" value={clientId} />
      <div className={styles.field}>
        <label htmlFor="site-name" className={styles.label}>
          New site&apos;s name
        </label>
        <p id="site-name-hint" className={styles.hint}>
          For the team only: it never appears on the site.
        </p>
        {state.error === undefined ? null : (
          <div
            ref={alert}
            id="site-name-error"
            role="alert"
            tabIndex={-1}
            autoFocus
          >
            {state.error}
          </div>
        )}
        <input
          id="site-name"
          name="name"
          className={styles.input}
          defaultValue={state.name}
          maxLength={SITE_NAME_MAX}
          autoComplete="off"
          required
          aria-invalid={state.error === undefined ? undefined : true}
          aria-describedby={
            state.error === undefined
              ? "site-name-hint"
              : "site-name-hint site-name-error"
          }
        />
        <Working pending={pending}>Adding…</Working>
      </div>
      <button type="submit" className={button.secondary} disabled={pending}>
        {pending ? "Adding…" : "Add site"}
      </button>
    </form>
  );
  return unloaded === undefined ? (
    form
  ) : (
    <UnloadedPage title={unloaded.title}>{form}</UnloadedPage>
  );
}
