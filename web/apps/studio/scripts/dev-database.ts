/**
 * The development database for `make studio`: `scripts/local_postgres.py
 * serve`, PostgreSQL 17 on 127.0.0.1 with its data in `.local/postgres/`. It
 * creates the roles and the database on first run and migrates before it says
 * it is ready. It stops when its stdin closes.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

import { ROOT } from "./test-stack.ts";

/** What the database prints once it is migrated and listening. */
export interface DevDatabase {
  /** Its port, on 127.0.0.1. */
  readonly database_port: number;
}

/**
 * Starts the development database and waits until it is ready.
 *
 * @returns The database's ready line and its process.
 * @throws Error if it stops first, such as when `.env` has no
 *   `DATABASE_PASSWORD`: its own message is already on stderr.
 */
export function startDevDatabase(): Promise<{
  readonly database: DevDatabase;
  readonly child: ChildProcess;
}> {
  const child = spawn(
    "uv",
    ["run", "--quiet", "scripts/local_postgres.py", "serve"],
    {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  return new Promise((resolve, reject) => {
    createInterface({ input: child.stdout }).once("line", (line) => {
      resolve({ database: JSON.parse(line) as DevDatabase, child });
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      reject(
        new Error(
          `the database stopped (${String(code)}) before it was ready; see above.`,
        ),
      );
    });
  });
}
