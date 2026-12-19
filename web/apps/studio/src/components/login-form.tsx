"use client";

/**
 * The sign-in form: a plain form posting to `/auth/sign-in`, so it works by
 * keyboard alone and with JavaScript off. With JavaScript, the button says
 * it is signing in and can't be pressed twice.
 */
import { useState } from "react";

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
      <label htmlFor="email">Email</label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="username"
        required
        className={styles.field}
      />
      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        className={styles.field}
      />
      <button type="submit" disabled={busy} className={styles.submit}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
