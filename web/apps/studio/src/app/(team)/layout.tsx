/**
 * The frame of every protected page: a link past the bar to the content, then
 * one bar with the product name, the navigation, who is signed in and a
 * sign-out button. On a phone, who and sign-out fold into a `<details>`.
 *
 * The navigation holds only places that exist: today, Clients.
 *
 * It calls `requireMember()` for the header, but it is not the gate: Next.js
 * doesn't re-run a layout when someone moves between the pages under it, so
 * every page and route handler calls `requireMember()` itself. React's
 * `cache()` makes the two calls one request to the API.
 *
 * There is no `loading.tsx` here or above: nothing may stream before the
 * membership check, so a redirect is a real redirect with no page in it.
 */
import type { ReactNode } from "react";

import { NavLink } from "../../components/nav-link.tsx";
import { SignOutButton } from "../../components/sign-out-button.tsx";
import { requireMember } from "../../lib/member.ts";

import styles from "./team.module.css";

export default async function TeamLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  const gate = await requireMember();
  const who = gate.ok ? (
    <p className={styles.who}>
      {gate.member.email}{" "}
      <span className={styles.role}>({roleName(gate.member.role)})</span>
    </p>
  ) : null;
  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>
      <header className={styles.header}>
        <p className={styles.product}>Taban Studio</p>
        <nav aria-label="Main">
          <ul className={styles.links}>
            <li>
              <NavLink
                href="/clients"
                sections={["/clients/", "/sites/"]}
                className={styles.link}
              >
                Clients
              </NavLink>
            </li>
          </ul>
        </nav>
        {/* The styles show one of these two, by the window's width. */}
        <div className={styles.account}>
          {who}
          <SignOutButton />
        </div>
        <details className={styles.menu}>
          <summary>Account</summary>
          <div className={styles.panel}>
            {who}
            <SignOutButton />
          </div>
        </details>
      </header>
      {/* Focusable by the skip link only: it adds no stop for Tab. */}
      <main id="main" tabIndex={-1} className={styles.main}>
        {children}
      </main>
    </div>
  );
}

function roleName(role: "admin" | "member"): string {
  return role === "admin" ? "Admin" : "Member";
}
