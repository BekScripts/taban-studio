/**
 * The builder's command line. `make build-site` runs it:
 *
 *   node --import @taban/sections/jsx-loader src/cli.ts \
 *     --site <file> --media <folder> --out <folder> \
 *     [--base-url <address>] [--preview [--stand-ins] [--preview-link]] \
 *     [--year <yyyy>] [--clean] [--report <file>]
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { buildSite } from "./build.ts";
import { BuildError } from "./errors.ts";
import { formatSize } from "./media.ts";
import { writeReport } from "./report.ts";
import type { BuildReport } from "./report.ts";

const USAGE = `Usage: build-site --site <file> --media <folder> --out <folder> [options]

  --site <file>         the site file, as JSON
  --media <folder>      the folder the site file's storage keys are read from
  --out <folder>        the folder to write; must be absent or empty
  --base-url <address>  the site's address, such as https://example.com;
                        needed unless --preview, and then exactly https://
                        and the host, with no path
  --preview             show placeholders as badges instead of refusing them,
                        and tell search engines to stay out
  --stand-ins           with --preview: draw a stand-in for each media file
                        that is not in the media folder, instead of stopping
  --preview-link        with --preview: build for a link a client opens, with
                        the preview banner, the robots tag and _headers
  --year <yyyy>         the footer's copyright year (default: this year)
  --clean               replace a non-empty output folder
  --report <file>       also write what happened to this file, as JSON
`;

/**
 * Runs a build from command-line arguments.
 *
 * With `--report`, the report is written whatever happens once the options
 * are read: a finished build, a stopped one, or an error the builder did not
 * expect (which is then thrown on, as without a report).
 *
 * @returns The exit code: 0 for a finished build, 1 for one that stopped,
 *   2 for arguments that make no sense.
 */
export async function main(argv: readonly string[]): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        site: { type: "string" },
        media: { type: "string" },
        out: { type: "string" },
        "base-url": { type: "string" },
        preview: { type: "boolean", default: false },
        "stand-ins": { type: "boolean", default: false },
        "preview-link": { type: "boolean", default: false },
        year: { type: "string" },
        clean: { type: "boolean", default: false },
        report: { type: "string" },
        help: { type: "boolean", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`build-site: ${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const report = async (content: BuildReport): Promise<void> => {
    if (values.report !== undefined) await writeReport(values.report, content);
  };
  const { site, media, out } = values;
  if (!site || !media || !out) {
    const message = "--site, --media and --out are all needed.";
    console.error(`build-site: ${message}\n\n${USAGE}`);
    await report(stopped(new BuildError(message, { code: "arguments" })));
    return 2;
  }

  try {
    const result = await buildSite({
      sitePath: site,
      mediaDir: media,
      outDir: out,
      mode: values.preview ? "preview" : "publish",
      clean: values.clean,
      standIns: values["stand-ins"],
      previewLink: values["preview-link"],
      ...(values["base-url"] !== undefined && { baseUrl: values["base-url"] }),
      ...(values.year !== undefined && { year: Number(values.year) }),
    });
    const sizes = await Promise.all(
      result.files.map(
        async (file) => (await stat(join(result.outDir, file))).size,
      ),
    );
    console.log(
      `build-site: wrote ${String(result.files.length)} files to ${result.outDir}`,
    );
    result.files.forEach((file, index) => {
      // Videos and captions show their size: each has a budget (ADR 0015).
      const sized = /\.(mp4|webm|mov|m4v|vtt)$/.test(file)
        ? `  (${formatSize(sizes[index] ?? 0)})`
        : "";
      console.log(`  ${file}${sized}`);
    });
    for (const standIn of result.standIns) {
      console.log(
        `build-site: media "${standIn.media}" has no file at ${JSON.stringify(standIn.storageKey)}; drew a stand-in`,
      );
    }
    // Only counted here: a note quotes the site, so it goes in the report.
    if (result.notes.length > 0) {
      const count = result.notes.length;
      const links =
        count === 1 ? "1 broken link" : `${String(count)} broken links`;
      const where =
        values.report === undefined
          ? "pass --report to list them"
          : "the report lists them";
      console.log(
        `build-site: ${links} would refuse a publish build; ${where}`,
      );
    }
    await report({
      outcome: "built",
      reasons: result.notes,
      stand_ins: result.standIns.map((standIn) => ({
        media: standIn.media,
        storage_key: standIn.storageKey,
      })),
      files: result.files.map((path, index) => ({
        path,
        bytes: sizes[index] ?? 0,
      })),
    });
    return 0;
  } catch (error) {
    if (error instanceof BuildError) {
      console.error(`build-site: ${error.message}`);
      await report(stopped(error));
      return 1;
    }
    await report({
      outcome: "error",
      reasons: [{ code: "internal", message: String(error) }],
      stand_ins: [],
      files: [],
    });
    throw error;
  }
}

/**
 * The report of a build that stopped: refused when the site is only not
 * ready yet (a placeholder, a missing media file, a broken link), invalid
 * otherwise.
 */
function stopped(error: BuildError): BuildReport {
  const notReady = error.reasons.every(
    (reason) =>
      reason.code === "placeholder" ||
      reason.code === "media.missing" ||
      reason.code === "link.broken",
  );
  return {
    outcome: notReady ? "refused" : "invalid",
    reasons: error.reasons,
    stand_ins: [],
    files: [],
  };
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
