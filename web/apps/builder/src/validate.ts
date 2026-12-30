/**
 * The first step of every build: the site file goes through Python's
 * `parse_site_file`, the one authority on what a valid site file is.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { SiteFile } from "@taban/site-types";

import { BuildError } from "./errors.ts";

/** The repository root: this file is `web/apps/builder/src/validate.ts`. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Reads and checks a site file, and returns the one to render. */
export type SiteFileValidator = (sitePath: string) => Promise<SiteFile>;

interface Outcome {
  readonly code: number | string | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(file: string, args: readonly string[]): Promise<Outcome> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          code: error === null ? 0 : (error.code ?? null),
          stdout,
          stderr,
        });
      },
    );
  });
}

/**
 * Validates a site file with `scripts/validate_site_file.py` and returns
 * what the parser printed back: the validated file, after any migrations.
 * The builder renders that, never the raw input.
 *
 * @throws BuildError with the parser's own message, issue by issue, when the
 *   site file is invalid or unreadable, or when `uv` cannot be run.
 */
export const validateWithPython: SiteFileValidator = async (sitePath) => {
  const { code, stdout, stderr } = await run("uv", [
    "run",
    "--quiet",
    "scripts/validate_site_file.py",
    sitePath,
  ]);
  if (code === "ENOENT") {
    throw new BuildError(
      "Cannot validate the site file: `uv` was not found. Run `make setup` first.",
      { code: "environment" },
    );
  }
  if (code !== 0) {
    // The script exits 1 for an invalid site file and 2 for one it cannot
    // read; anything else is the validator itself failing.
    throw new BuildError(
      stderr.trim() || `Validating the site file failed (${String(code)}).`,
      {
        code:
          code === 1
            ? "site_file.invalid"
            : code === 2
              ? "arguments"
              : "environment",
      },
    );
  }
  return JSON.parse(stdout) as SiteFile;
};
