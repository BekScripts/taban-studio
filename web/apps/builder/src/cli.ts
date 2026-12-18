/**
 * The builder's command line. `make build-site` runs it:
 *
 *   node --import @solise/sections/jsx-loader src/cli.ts \
 *     --site <file> --media <folder> --out <folder> \
 *     [--base-url <address>] [--preview] [--year <yyyy>] [--clean]
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { buildSite } from "./build.ts";
import { BuildError } from "./errors.ts";
import { formatSize } from "./media.ts";

const USAGE = `Usage: build-site --site <file> --media <folder> --out <folder> [options]

  --site <file>         the site file, as JSON
  --media <folder>      the folder the site file's storage keys are read from
  --out <folder>        the folder to write; must be absent or empty
  --base-url <address>  the site's address, such as https://example.com;
                        needed unless --preview
  --preview             show placeholders as badges instead of refusing them,
                        and tell search engines to stay out
  --year <yyyy>         the footer's copyright year (default: this year)
  --clean               replace a non-empty output folder
`;

/**
 * Runs a build from command-line arguments.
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
        year: { type: "string" },
        clean: { type: "boolean", default: false },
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
  const { site, media, out } = values;
  if (!site || !media || !out) {
    console.error(
      `build-site: --site, --media and --out are all needed.\n\n${USAGE}`,
    );
    return 2;
  }

  try {
    const result = await buildSite({
      sitePath: site,
      mediaDir: media,
      outDir: out,
      mode: values.preview ? "preview" : "publish",
      clean: values.clean,
      ...(values["base-url"] !== undefined && { baseUrl: values["base-url"] }),
      ...(values.year !== undefined && { year: Number(values.year) }),
    });
    console.log(
      `build-site: wrote ${String(result.files.length)} files to ${result.outDir}`,
    );
    for (const file of result.files) {
      // Videos and captions show their size: each has a budget (ADR 0015).
      const sized = /\.(mp4|webm|mov|m4v|vtt)$/.test(file)
        ? `  (${formatSize((await stat(join(result.outDir, file))).size)})`
        : "";
      console.log(`  ${file}${sized}`);
    }
    return 0;
  } catch (error) {
    if (error instanceof BuildError) {
      console.error(`build-site: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
