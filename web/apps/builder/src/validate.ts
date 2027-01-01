/**
 * The first step of every build: the site file goes through Python's
 * `parse_site_file`, the one authority on what a valid site file is.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { SiteFile } from "@taban/site-types";

import { BuildError } from "./errors.ts";

/** The repository root: this file is `web/apps/builder/src/validate.ts`. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Reads and checks a site file, and returns the one to render. */
export type SiteFileValidator = (sitePath: string) => Promise<SiteFile>;

/** The most the validator may print: the validated site file, as JSON. */
const STDOUT_LIMIT = 64 * 1024 * 1024;
/** The most the parser may say about a site file it refuses. */
const WORDS_LIMIT = 1024 * 1024;

/**
 * Runs the validator with its stderr on descriptor 3, so the parser's words
 * never share a stream with what `uv` prints. A fixed text: the site file's
 * path is only ever a positional argument.
 */
const PARSER_WORDS_ON_3 = 'exec python "$@" 2>&3';

type Outcome =
  | { readonly kind: "not-started"; readonly code: string | undefined }
  | { readonly kind: "too-much-output" }
  | {
      readonly kind: "ended";
      /** Null when a signal ended it. */
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
      readonly stdout: string;
      readonly words: string;
    };

/** Kills a detached child and everything it started, while it is still ours. */
function killGroup(child: ChildProcess): void {
  // Once it has ended, its id may belong to another process.
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // It ended a moment ago, so there is nothing left to kill.
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

/**
 * Runs the validator through `uv`, which syncs the environment first.
 *
 * `uv`'s own stderr goes straight to the builder's, and is never kept. A
 * child that could not start may emit both `error` and `close`: the first to
 * settle the promise is the answer.
 */
function runValidator(sitePath: string): Promise<Outcome> {
  return new Promise((settle) => {
    let child: ChildProcess;
    try {
      child = spawn(
        "uv",
        [
          "run",
          "--quiet",
          "/bin/sh",
          "-c",
          PARSER_WORDS_ON_3,
          "sh",
          "scripts/validate_site_file.py",
          sitePath,
        ],
        {
          cwd: ROOT,
          // A process group of its own, so that killGroup reaches `python`.
          detached: true,
          stdio: ["ignore", "pipe", "inherit", "pipe"],
        },
      );
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      settle({ kind: "not-started", code });
      return;
    }
    child.on("error", (error: NodeJS.ErrnoException) => {
      settle({ kind: "not-started", code: error.code });
    });

    // A child that could not start may have no streams, whatever its type says.
    const streams = child.stdio as ChildProcess["stdio"] | undefined;
    let tooMuch = false;
    const capture = (descriptor: 1 | 3, limit: number): (() => string) => {
      const stream = streams?.[descriptor];
      const chunks: Buffer[] = [];
      let size = 0;
      stream?.on("data", (chunk: Buffer) => {
        if (tooMuch) return;
        size += chunk.length;
        if (size <= limit) {
          chunks.push(chunk);
          return;
        }
        tooMuch = true;
        killGroup(child);
        streams?.[1]?.destroy();
        streams?.[3]?.destroy();
      });
      return () => Buffer.concat(chunks).toString("utf8");
    };
    const stdout = capture(1, STDOUT_LIMIT);
    const words = capture(3, WORDS_LIMIT);

    child.on("close", (code, signal) => {
      settle(
        tooMuch
          ? { kind: "too-much-output" }
          : { kind: "ended", code, signal, stdout: stdout(), words: words() },
      );
    });
  });
}

/**
 * Validates a site file with `scripts/validate_site_file.py` and returns
 * what the parser printed back: the validated file, after any migrations.
 * The builder renders that, never the raw input.
 *
 * @throws BuildError with the parser's own message, issue by issue, when the
 *   site file is invalid or unreadable. When the validator cannot run or
 *   fails in any other way, the code is `environment` and the message a fixed
 *   one: what `uv` printed is on the builder's stderr.
 */
export const validateWithPython: SiteFileValidator = async (sitePath) => {
  const outcome = await runValidator(sitePath);
  if (outcome.kind === "not-started") {
    throw new BuildError(
      outcome.code === "ENOENT"
        ? "Cannot validate the site file: `uv` was not found. Run `make setup` first."
        : `Cannot validate the site file: \`uv\` could not be started (${outcome.code ?? "unknown error"}).`,
      { code: "environment" },
    );
  }
  if (outcome.kind === "too-much-output") {
    throw new BuildError(
      "Validating the site file failed: the validator printed more than the builder accepts.",
      { code: "environment" },
    );
  }
  const { code, signal, stdout, words } = outcome;
  if (code === 0) return JSON.parse(stdout) as SiteFile;

  // The script exits 1 for an invalid site file and 2 for one it cannot read,
  // and says why. `uv` uses the same codes for its own failures, but never
  // writes to the parser's descriptor.
  const message = words.trim();
  if (message !== "" && (code === 1 || code === 2)) {
    throw new BuildError(message, {
      code: code === 1 ? "site_file.invalid" : "arguments",
    });
  }
  throw new BuildError(
    `Validating the site file failed (${signal ?? String(code)}).`,
    { code: "environment" },
  );
};
