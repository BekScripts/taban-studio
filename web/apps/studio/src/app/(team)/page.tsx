/**
 * `/`: the home page. Shows who is signed in, from `GET /v1/me`, and links on
 * to the clients.
 *
 * The worked example of a protected page (the `studio-screen` skill): it
 * calls `requireMember()` first, and shows a `<Problem>` if the API can't
 * answer.
 */
import Link from "next/link";

import button from "../../components/button.module.css";
import { Problem } from "../../components/problem.tsx";
import { requireMember } from "../../lib/member.ts";

import styles from "./team.module.css";

export const metadata = { title: "Home" };

export default async function HomePage() {
  const gate = await requireMember();
  if (!gate.ok) return <Problem failure={gate.failure} retry={gate.path} />;
  const { member } = gate;
  return (
    <section aria-labelledby="home-title">
      <h1 id="home-title">You're signed in</h1>
      <dl className={styles.details}>
        <dt>Email</dt>
        <dd>{member.email}</dd>
        <dt>Role</dt>
        <dd>{member.role === "admin" ? "Admin" : "Member"}</dd>
      </dl>
      <p>
        <Link href="/clients" className={button.primary}>
          Go to clients
        </Link>
      </p>
    </section>
  );
}
