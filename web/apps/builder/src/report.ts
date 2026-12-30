/**
 * The build report: what a build did, as JSON, for a program running the
 * builder (the API's build service). It never has to parse the builder's
 * messages: each reason carries a code.
 */
import { writeFile } from "node:fs/promises";

import type { BuildReason } from "./errors.ts";

/**
 * What a build did.
 *
 * - `outcome`: `built` (the output folder is written), `refused` (the site is
 *   not ready yet: a placeholder in a publish build, or a media file that is
 *   not there), `invalid` (anything else that stopped it: an option, the site
 *   file, a media file that is not what the site file says) or `error` (the
 *   builder failed in a way it did not expect: a bug).
 * - `reasons`: why it stopped; empty for a finished build.
 * - `stand_ins`: each media file drawn as a stand-in (`--stand-ins`).
 * - `files`: every file written, with its size in bytes, sorted by path.
 */
export interface BuildReport {
  readonly outcome: "built" | "refused" | "invalid" | "error";
  readonly reasons: readonly BuildReason[];
  readonly stand_ins: readonly {
    readonly media: string;
    readonly storage_key: string;
  }[];
  readonly files: readonly { readonly path: string; readonly bytes: number }[];
}

/** Writes a report as JSON, replacing any file already there. */
export async function writeReport(
  path: string,
  report: BuildReport,
): Promise<void> {
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
}
