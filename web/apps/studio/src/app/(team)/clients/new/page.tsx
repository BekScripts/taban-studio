/**
 * `/clients/new`: add a client. The form posts to a server action, so it
 * works with JavaScript off; a refused post comes back with what was typed.
 */
import Link from "next/link";

import { ClientForm } from "../../../../components/client-form.tsx";
import { Problem } from "../../../../components/problem.tsx";
import { requireMember } from "../../../../lib/member.ts";

import styles from "../clients.module.css";

import { createClient } from "./actions.ts";

/** This page: where its form posts with JavaScript off. */
const POST_TO = "/clients/new";

export const metadata = { title: "Add a client" };

export default async function NewClientPage() {
  const gate = await requireMember();
  if (!gate.ok) {
    // The form only if it holds this post's answer: see `unloaded.tsx`.
    return (
      <ClientForm
        action={createClient}
        postTo={POST_TO}
        unloaded={{
          title: "Add a client",
          problem: <Problem failure={gate.failure} retry={gate.path} />,
        }}
      />
    );
  }
  return (
    <section aria-labelledby="new-client-title">
      <nav aria-label="Breadcrumb">
        <ol className={styles.crumbs}>
          <li>
            <Link href="/clients">Clients</Link>
          </li>
        </ol>
      </nav>
      <h1 id="new-client-title">Add a client</h1>
      <p className={styles.intro}>
        The person you deal with and their details are for the team. The
        business&apos;s public phone and email go in its intake.
      </p>
      <ClientForm action={createClient} postTo={POST_TO} />
    </section>
  );
}
