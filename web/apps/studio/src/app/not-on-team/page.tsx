/**
 * `/not-on-team`: for someone Supabase signed in but the API says is not on
 * the team. Needs a session, not membership; shows nobody's data.
 */
import { SignOutButton } from "../../components/sign-out-button.tsx";
import styles from "../page-shell.module.css";

export const metadata = { title: "Not on the team" };

export default function NotOnTeamPage() {
  return (
    <main className={styles.page}>
      <h1>This account isn't on the Taban Digital team</h1>
      <p>
        You signed in, but this account can't use Taban Studio. If that's wrong,
        ask an admin to add you, then sign in again.
      </p>
      <SignOutButton />
    </main>
  );
}
