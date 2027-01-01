/**
 * `/clients`: the leads and active clients, newest first, and a way to add
 * one.
 *
 * The clients are in the page twice, as a table and as a plain list. The
 * styles show the table from 768px up and the list below, with
 * `display: none`, so the keyboard and screen readers meet exactly one. Both
 * are drawn from `rowOf`, so they can't disagree.
 */
import type { ClientOut } from "@taban/services";
import Link from "next/link";

import button from "../../../components/button.module.css";
import { Empty } from "../../../components/empty.tsx";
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
  const clients = outcome.data.map(rowOf);
  return (
    <section aria-labelledby="clients-title">
      <div className={styles.heading}>
        <h1 id="clients-title">Clients</h1>
        <Link href="/clients/new" className={button.primary}>
          Add a client
        </Link>
      </div>
      {clients.length === 0 ? (
        <Empty words="No clients yet." />
      ) : (
        <>
          <table className={styles.table}>
            <caption className={styles.hidden}>Clients, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Client</th>
                <th scope="col">Kind</th>
                <th scope="col">Status</th>
                <th scope="col">Intake</th>
                <th scope="col">
                  <span className={styles.hidden}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id}>
                  <th scope="row">
                    <Link href={client.href}>{client.name}</Link>
                  </th>
                  <td>{client.kind}</td>
                  <td>{client.status}</td>
                  <td>{client.intake}</td>
                  <td>
                    <IntakeLink client={client} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className={styles.list}>
            {clients.map((client) => (
              <li key={client.id}>
                <Link href={client.href} className={styles.name}>
                  {client.name}
                </Link>
                <p>{`${client.kind} · ${client.status} · ${client.intake}`}</p>
                <IntakeLink client={client} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** What the list says about one client: words and links, ready to show. */
interface Row {
  readonly id: string;
  readonly name: string;
  readonly href: string;
  readonly kind: string;
  readonly status: string;
  readonly intake: string;
}

function rowOf(client: ClientOut): Row {
  return {
    id: client.id,
    name: client.name,
    href: `/clients/${client.id}`,
    kind: labelOf(BUSINESS_KINDS, client.business_kind),
    status: labelOf(CLIENT_STATUSES, client.status),
    intake:
      client.current_intake_version_id === null
        ? "No intake yet"
        : "Intake started",
  };
}

/** "Intake →", named for its client when read out of its row. */
function IntakeLink({ client }: { readonly client: Row }) {
  return (
    <Link href={`${client.href}/intake`} className={styles.intake}>
      Intake
      <span className={styles.hidden}>{` for ${client.name}`}</span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}
