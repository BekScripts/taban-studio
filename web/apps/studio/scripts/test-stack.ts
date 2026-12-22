/**
 * The test stack: `scripts/serve_test_api.py` starts the API, the fake
 * Supabase Auth and a throwaway PostgreSQL on 127.0.0.1, on free ports. Used by
 * `make check-studio-browser` and `make studio-local`.
 *
 * Its settings come from the script alone: it reads no `.env` file and no
 * environment variable, so a real Supabase project or team never reaches it.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** The team app's folder. */
export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The repository's root. */
export const ROOT = join(APP_DIR, "../../..");
/** The `next` command. */
export const NEXT = join(APP_DIR, "node_modules/.bin/next");

/** A fictional account the fake Supabase Auth knows. */
export interface FakeAccount {
  readonly id: string;
  readonly email: string;
  readonly password: string;
}

/** What the stack prints once it is listening. */
export interface Stack {
  /** The API. */
  readonly base_url: string;
  /** The fake Supabase Auth's project URL. */
  readonly supabase_url: string;
  /** The `apikey` the fake expects. */
  readonly publishable_key: string;
  /** The throwaway PostgreSQL's port, on 127.0.0.1. */
  readonly database_port: number;
  /** `member` and `admin` are on the team; `stranger` isn't; `limited` is always refused 429. */
  readonly users: Readonly<
    Record<"member" | "admin" | "stranger" | "limited", FakeAccount>
  >;
}

/**
 * Starts the stack and waits until it is listening. It stops when its stdin
 * closes: end `child.stdin` to stop it, and it stops if this process dies.
 *
 * @param logs - "inherit" to show the API's logs, "ignore" to drop them.
 */
export function startTestStack(
  logs: "inherit" | "ignore",
): Promise<{ readonly stack: Stack; readonly child: ChildProcess }> {
  const child = spawn("uv", ["run", "--quiet", "scripts/serve_test_api.py"], {
    cwd: ROOT,
    stdio: ["pipe", "pipe", logs],
  });
  return new Promise((resolve, reject) => {
    createInterface({ input: child.stdout }).once("line", (line) => {
      resolve({ stack: JSON.parse(line) as Stack, child });
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      reject(
        new Error(
          `The test API stopped (${String(code)}) before it was ready.`,
        ),
      );
    });
  });
}
