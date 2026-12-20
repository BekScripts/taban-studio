/**
 * Proves a process tree listens on loopback only, for `scripts/run-studio.ts`.
 *
 * Every listening TCP socket and every unconnected UDP socket of the tree,
 * found with `ps` and `lsof`, must be bound to 127.0.0.0/8 or ::1. A socket
 * bound to `*` (every network interface) or to a network address can be
 * reached from the local network, and the fake Supabase Auth's passwords are
 * published.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** A socket that can be reached by another program. */
export interface Listener {
  readonly pid: number;
  /** `TCP` or `UDP`. */
  readonly protocol: string;
  /** As `lsof` prints it: `127.0.0.1:3000`, `[::1]:3000`, `*:3000`. */
  readonly address: string;
}

/** A process: its id and its command line, to tell it from a reused pid. */
export interface Process {
  readonly pid: number;
  readonly command: string;
}

/**
 * The processes under `root`, children first, from the output of
 * `ps -A -o pid=,ppid=,command=`. `root` itself is not included.
 */
export function descendants(root: number, table: string): Process[] {
  const children = new Map<number, Process[]>();
  for (const { pid, ppid, command } of parseTable(table)) {
    const siblings = children.get(ppid) ?? [];
    siblings.push({ pid, command });
    children.set(ppid, siblings);
  }
  const found: Process[] = [];
  const queue = [root];
  // An array's iterator also visits what is pushed onto it during the loop.
  for (const parent of queue) {
    for (const child of children.get(parent) ?? []) {
      if (found.some((known) => known.pid === child.pid)) continue;
      found.push(child);
      queue.push(child.pid);
    }
  }
  return found;
}

/**
 * The sockets another program could reach, from the output of
 * `lsof -F pPnT`: TCP sockets in the LISTEN state, and UDP sockets not
 * connected to one peer.
 */
export function parseListeners(output: string): Listener[] {
  const listeners: Listener[] = [];
  let pid = 0;
  let file: { protocol: string; name: string; state: string } | undefined;
  const flush = (): void => {
    if (file === undefined) return;
    const listening =
      (file.protocol === "TCP" && file.state === "LISTEN") ||
      (file.protocol === "UDP" &&
        file.name !== "" &&
        !file.name.includes("->"));
    if (listening)
      listeners.push({ pid, protocol: file.protocol, address: file.name });
    file = undefined;
  };
  for (const line of output.split("\n")) {
    const field = line.slice(0, 1);
    const value = line.slice(1);
    if (field === "p") {
      flush();
      pid = Number(value);
    } else if (field === "f") {
      flush();
      file = { protocol: "", name: "", state: "" };
    } else if (file !== undefined && field === "P") {
      file.protocol = value;
    } else if (file !== undefined && field === "n") {
      file.name = value;
    } else if (file !== undefined && field === "T" && value.startsWith("ST=")) {
      file.state = value.slice(3);
    }
  }
  flush();
  return listeners;
}

/** Whether an `lsof` address is bound to loopback: 127.0.0.0/8 or ::1. */
export function isLoopback(address: string): boolean {
  const host = address
    .slice(0, address.lastIndexOf(":"))
    .replace(/^\[|\]$/g, "");
  return (
    /^127(\.\d{1,3}){3}$/.test(host) ||
    host === "::1" ||
    /^::ffff:127(\.\d{1,3}){3}$/i.test(host)
  );
}

/**
 * Which of `processes` are still running, from the output of
 * `ps -A -o pid=,ppid=,command=`: same pid and same command line, so a pid
 * reused by another program doesn't count.
 */
export function stillRunning(
  processes: readonly Process[],
  table: string,
): Process[] {
  const running = new Map(
    parseTable(table).map(({ pid, command }) => [pid, command]),
  );
  return processes.filter(
    (process) => running.get(process.pid) === process.command,
  );
}

function parseTable(
  table: string,
): { readonly pid: number; readonly ppid: number; readonly command: string }[] {
  const rows = [];
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
    if (match === null) continue;
    const [, pid = "", ppid = "", command = ""] = match;
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      command: command.trim(),
    });
  }
  return rows;
}

/** Every process now, as `ps -A -o pid=,ppid=,command=` prints them. */
export async function processTable(): Promise<string> {
  const { stdout } = await exec("ps", ["-A", "-o", "pid=,ppid=,command="], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

/** The processes under `root` now, children first. */
export async function processTree(root: number): Promise<Process[]> {
  return descendants(root, await processTable());
}

/**
 * Every socket the processes under `root` could be reached on.
 *
 * @throws Error if `lsof` isn't installed: nothing can be proven without it.
 */
export async function listeners(root: number): Promise<Listener[]> {
  const tree = await processTree(root);
  if (tree.length === 0) return [];
  const pids = tree.map((process) => String(process.pid)).join(",");
  try {
    const { stdout } = await exec("lsof", [
      "-nP",
      "-w",
      "-a",
      "-p",
      pids,
      "-i",
      "-F",
      "pPnT",
    ]);
    return parseListeners(stdout);
  } catch (error) {
    // lsof exits 1, printing nothing, when no process has a socket.
    const failure = error as { code?: unknown; stdout?: unknown };
    if (failure.code === 1) {
      return parseListeners(
        typeof failure.stdout === "string" ? failure.stdout : "",
      );
    }
    if (failure.code === "ENOENT") {
      throw new Error(
        "lsof is needed to prove nothing listens beyond 127.0.0.1, and it isn't installed.",
        { cause: error },
      );
    }
    throw error;
  }
}
