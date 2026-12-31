"use client";

/**
 * The sign-in form: a plain form posting to `/auth/sign-in`, so it works by
 * keyboard alone and with JavaScript off. With JavaScript, the button says
 * it is signing in and can't be pressed twice.
 */
import { useState } from "react";

import button from "./button.module.css";
import form from "./form.module.css";
import styles from "./login-form.module.css";

export function LoginForm({ next }: { readonly next: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <form
      method="post"
      action="/auth/sign-in"
      className={styles.form}
      aria-busy={busy}
      onSubmit={() => {
        setBusy(true);
      }}
    >
      <input type="hidden" name="next" value={next} />
      <div className={form.field}>
        <label htmlFor="email" className={form.label}>
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          className={form.input}
        />
      </div>
      <div className={form.field}>
        <label htmlFor="password" className={form.label}>
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={form.input}
        />
      </div>
      <button type="submit" disabled={busy} className={button.primary}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
