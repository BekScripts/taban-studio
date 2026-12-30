/**
 * `/clients`: the leads and active clients, newest first, and a way to add
 * one.
 */
import Link from "next/link";

import { Problem } from "../../../components/problem.tsx";
import {
  BUSINESS_KINDS,
  CLIENT_STATUSES,
  labelOf,
} from "../../../lib/labels.ts";
import { requireMember } from "../../../lib/member.ts";
import { shown, teamServices } from "../../../lib/services.ts";

import styles from "./clients.module.css";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const gate = await requireMember();
  if (!gate.ok) return <Problem failure={gate.failure} retry={gate.path} />;
  const outcome = await (await teamServices()).listClients();
  if (!outcome.ok) {
    const failure = await shown(outcome.failure, gate.path);
    return <Problem failure={failure} retry={gate.path} />;
  }
  const clients = outcome.data;
  return (
    <section aria-labelledby="clients-title">
      <div className={styles.heading}>
        <h1 id="clients-title">Clients</h1>
        <Link href="/clients/new" className={styles.action}>
          Add a client
        </Link>
      </div>
      {clients.length === 0 ? (
        <p>No clients yet.</p>
      ) : (
        <ul className={styles.list}>
          {clients.map((client) => (
            <li key={client.id} className={styles.item}>
              <Link href={`/clients/${client.id}`} className={styles.name}>
                {client.name}
              </Link>
              <p className={styles.meta}>
                {labelOf(BUSINESS_KINDS, client.business_kind)} ·{" "}
                {labelOf(CLIENT_STATUSES, client.status)} ·{" "}
                {client.current_intake_version_id === null
                  ? "No intake yet"
                  : "Intake started"}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
