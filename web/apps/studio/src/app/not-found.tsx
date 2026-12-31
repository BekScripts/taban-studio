/**
 * Paths that match no route. A signed-out visitor never sees this: the proxy
 * sends them to sign in for any path it doesn't know, so nobody can probe
 * which exist. An unknown client or site has `(team)/not-found.tsx` instead,
 * inside the team shell.
 */
import link from "../components/link.module.css";

import styles from "./page-shell.module.css";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className={styles.page}>
      <h1>Page not found</h1>
      <p>There is nothing at this address.</p>
      <p>
        <a href="/" className={link.alone}>
          Go to the start page
        </a>
      </p>
    </main>
  );
}
