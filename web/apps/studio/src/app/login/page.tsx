/**
 * `/login`: the only page a signed-out visitor can reach.
 *
 * Email and password; accounts are created by an admin in the Supabase
 * dashboard, so there is no sign-up and no password reset here. The form
 * posts to `/auth/sign-in`, which sends the visitor back with `?error=` when
 * signing in fails. A wrong email and a wrong password get the same message.
 */
import { LoginForm } from "../../components/login-form.tsx";
import { safeNext } from "../../lib/safe-next.ts";
import styles from "../page-shell.module.css";

export const metadata = { title: "Sign in" };

type Search = Record<string, string | string[] | undefined>;

const UNEXPECTED = "Sign-in didn't work. Try again.";

/**
 * A Map, not an object: `?error=constructor` must not find an inherited
 * property, which React would refuse to render.
 */
const MESSAGES: ReadonlyMap<string, string> = new Map([
  ["credentials", "That email and password don't match an account."],
  ["rate-limited", "Too many attempts. Wait a minute, then try again."],
  ["unavailable", "Sign-in isn't reachable right now. Try again shortly."],
  ["unexpected", UNEXPECTED],
]);

export default async function LoginPage({
  searchParams,
}: {
  readonly searchParams: Promise<Search>;
}) {
  const params = await searchParams;
  const one = (name: string): string | undefined => {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    return typeof value === "string" ? value : undefined;
  };
  const error = one("error");
  const notice =
    (error === undefined ? undefined : (MESSAGES.get(error) ?? UNEXPECTED)) ??
    (one("ended") === "1" ? "Your session ended. Sign in again." : undefined);
  const signedOut = notice === undefined && one("signed-out") === "1";

  return (
    <main className={styles.page}>
      <h1>Sign in to Taban Studio</h1>
      {notice === undefined ? null : (
        <p role="alert" tabIndex={-1} autoFocus>
          {notice}
        </p>
      )}
      {signedOut ? (
        <p role="status" tabIndex={-1} autoFocus className={styles.notice}>
          You&apos;ve signed out.
        </p>
      ) : null}
      <LoginForm next={safeNext(one("next"))} />
      <p className={styles.muted}>No account? Ask an admin to add you.</p>
    </main>
  );
}
