/**
 * Signs out: a plain form, so it works with JavaScript off. The proxy checks
 * the post came from the team app itself.
 */
import button from "./button.module.css";
import styles from "./sign-out-button.module.css";

export function SignOutButton() {
  return (
    <form method="post" action="/auth/sign-out" className={styles.form}>
      <button type="submit" className={button.secondary}>
        Sign out
      </button>
    </form>
  );
}
