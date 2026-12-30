/**
 * The port `make studio` gives the team app: the one in `STUDIO_ORIGIN`, so a
 * git worktree whose `.env.local` names another port runs beside the others.
 */
import { parseEnv } from "node:util";

/** The team app's port when nothing names another. */
export const DEFAULT_PORT = 3000;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Reads the port from `STUDIO_ORIGIN`, as Next.js would find it.
 *
 * @param variable - `STUDIO_ORIGIN` from the environment, which beats the file.
 * @param envLocal - The text of `.env.local`; empty if there is none.
 * @returns The port, or 3000 if the origin is missing, not on this computer, or
 *   names no port.
 */
export function studioPort(
  variable: string | undefined,
  envLocal: string,
): number {
  const origin = variable ?? parseEnv(envLocal).STUDIO_ORIGIN;
  if (origin === undefined || !URL.canParse(origin)) return DEFAULT_PORT;
  const url = new URL(origin);
  if (!LOOPBACK.has(url.hostname) || url.port === "") return DEFAULT_PORT;
  return Number(url.port);
}
