/**
 * The frame of every protected page: the product name, who is signed in, a
 * sign-out button, and the navigation area later screens fill.
 *
 * It calls `requireMember()` for the header, but it is not the gate: Next.js
 * doesn't re-run a layout when someone moves between the pages under it, so
 * every page and route handler calls `requireMember()` itself. React's
 * `cache()` makes the two calls one request to the API.
 *
 * There is no `loading.tsx` here or above: nothing may stream before the
 * membership check, so a redirect is a real redirect with no page in it.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { SignOutButton } from "../../components/sign-out-button.tsx";
import { requireMember } from "../../lib/member.ts";

import styles from "./team.module.css";

export default async function TeamLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  const gate = await requireMember();
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <p className={styles.product}>Taban Studio</p>
        <div className={styles.account}>
          {gate.ok ? (
            <p className={styles.who}>
              {gate.member.email}{" "}
              <span className={styles.role}>
                ({roleName(gate.member.role)})
              </span>
            </p>
          ) : null}
          <SignOutButton />
        </div>
      </header>
      <nav aria-label="Main" className={styles.nav}>
        <ul className={styles.links}>
          <li>
            <Link href="/clients" className={styles.link}>
              Clients
            </Link>
          </li>
        </ul>
      </nav>
      <main className={styles.main}>{children}</main>
    </div>
  );
}

function roleName(role: "admin" | "member"): string {
  return role === "admin" ? "Admin" : "Member";
}
