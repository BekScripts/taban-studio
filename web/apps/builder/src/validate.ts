/**
 * The first step of every build: the site file goes through Python's
 * `parse_site_file`, the one authority on what a valid site file is.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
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

/**
 * Runs the command given to it, and makes sure that nothing of it outlives
 * the builder. It leads a process group of its own. A fixed text, like the one
 * above.
 *
 * - Descriptor 4 is the lifeline: only the builder holds the other end, and
 *   never writes to it. However the builder dies, SIGKILL included, the
 *   system closes it. `read` then ends, and the group kills itself.
 * - Descriptor 5 takes the command's exit code, as one line. The supervisor
 *   stays until the builder kills the group, so the group's id stays its own.
 * - The command gets neither of them, so it can't report for itself. Its
 *   descriptor 6 is the builder's stderr, which `python` keeps through
 *   `2>&3`: when that stream ends, every process of the group has ended.
 */
const SUPERVISOR = `( "$@" 4<&- 5>&- 6>&2; echo "$?" >&5 ) &
exec 5>&-
read -r _ <&4
kill -KILL 0`;

/** The only thing the supervisor may report. */
const EXIT_CODE_LINE = /^\d{1,3}\n$/;

type Outcome =
  | { readonly kind: "not-started"; readonly code: string | undefined }
  | { readonly kind: "too-much-output" }
  | { readonly kind: "no-exit-code" }
  | {
      readonly kind: "ended";
      readonly code: number;
      readonly stdout: string;
      readonly words: string;
    };

/** Kills the supervisor's group, while its id is certainly still its own. */
function killGroup(supervisor: ChildProcess): void {
  // Once Node has seen it exit, its id may belong to another process.
  if (
    supervisor.pid === undefined ||
    supervisor.exitCode !== null ||
    supervisor.signalCode !== null
  ) {
    return;
  }
  try {
    process.kill(-supervisor.pid, "SIGKILL");
  } catch (error) {
    // The whole group has just ended, so there is nothing left to kill. macOS
    // says EPERM while the supervisor has yet to be reaped.
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
}

/**
 * Runs the validator through `uv`, which syncs the environment first.
 *
 * `uv`'s own stderr goes straight to the builder's, and is never kept. Every
 * answer waits for `close`: the supervisor has ended, and all that the
 * validator wrote has been read.
 */
function runValidator(sitePath: string): Promise<Outcome> {
  return new Promise((settle) => {
    let supervisor: ChildProcess;
    try {
      supervisor = spawn(
        "/bin/sh",
        [
          "-c",
          SUPERVISOR,
          "sh",
          "uv",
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
          // The leader of a process group of its own.
          detached: true,
          stdio: ["ignore", "pipe", "inherit", "pipe", "pipe", "pipe"],
        },
      );
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      settle({ kind: "not-started", code });
      return;
    }
    // One that could not start may have no streams, whatever its type says.
    const streams = supervisor.stdio as
      readonly (Readable | null | undefined)[] | undefined;
    const letGo = (...descriptors: readonly number[]): void => {
      for (const descriptor of descriptors) streams?.[descriptor]?.destroy();
    };

    let failure: Outcome | undefined;
    supervisor.on("error", (error: NodeJS.ErrnoException) => {
      failure ??= { kind: "not-started", code: error.code };
      if (streams === undefined) settle(failure);
    });

    const capture = (descriptor: 1 | 3, limit: number): (() => string) => {
      const stream = streams?.[descriptor];
      const chunks: Buffer[] = [];
      let size = 0;
      stream?.on("data", (chunk: Buffer) => {
        if (failure !== undefined) return;
        size += chunk.length;
        if (size <= limit) {
          chunks.push(chunk);
          return;
        }
        failure = { kind: "too-much-output" };
        killGroup(supervisor);
        letGo(1, 3);
      });
      return () => Buffer.concat(chunks).toString("utf8");
    };
    const stdout = capture(1, STDOUT_LIMIT);
    const words = capture(3, WORDS_LIMIT);

    // The command has ended, or whatever reports it has. All it wrote is in
    // the pipes already, so nothing is lost by killing what it left behind.
    let report = "";
    streams?.[5]?.on("data", (chunk: Buffer) => {
      // One character more than the longest line shows that there is more.
      report = (report + chunk.toString("latin1")).slice(0, 5);
      if (report.includes("\n") || report.length === 5) killGroup(supervisor);
    });
    streams?.[5]?.on("end", () => {
      if (!report.includes("\n")) killGroup(supervisor);
    });
    supervisor.on("exit", () => {
      // Someone else ended it. What it ran may hold its pipes for ever, and
      // nobody is left to watch the lifeline.
      if (!report.includes("\n")) letGo(1, 3, 4, 5);
    });

    supervisor.on("close", () => {
      settle(
        failure ??
          (EXIT_CODE_LINE.test(report)
            ? {
                kind: "ended",
                code: Number(report),
                stdout: stdout(),
                words: words(),
              }
            : { kind: "no-exit-code" }),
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
      `Cannot validate the site file: \`uv\` could not be started (${outcome.code ?? "unknown error"}).`,
      { code: "environment" },
    );
  }
  if (outcome.kind === "too-much-output") {
    throw new BuildError(
      "Validating the site file failed: the validator printed more than the builder accepts.",
      { code: "environment" },
    );
  }
  if (outcome.kind === "no-exit-code") {
    throw new BuildError(
      "Validating the site file failed: the validator ended without an exit code.",
      { code: "environment" },
    );
  }
  const { code, stdout, words } = outcome;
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
    // The shell's own code for a command it can't find.
    code === 127
      ? "Cannot validate the site file: `uv` was not found. Run `make setup` first."
      : `Validating the site file failed (${String(code)}).`,
    { code: "environment" },
  );
};
