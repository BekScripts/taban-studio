/**
 * The catalog's command line. `make catalog` runs it:
 *
 *   node --import @solise/sections/jsx-loader src/catalog-cli.ts \
 *     --fixtures <folder> --out <folder> [--year <yyyy>]
 */
import { parseArgs } from "node:util";

import { buildCatalog } from "./catalog.ts";
import { BuildError } from "./errors.ts";

const USAGE = `Usage: catalog --fixtures <folder> --out <folder> [--year <yyyy>]

  --fixtures <folder>  the fixture sites: one <slug>/site.json with media/ each
  --out <folder>       the folder to write; whatever is there is replaced
  --year <yyyy>        the copyright year in full-page views (default: this year)
`;

/**
 * Builds the catalog from command-line arguments.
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
        fixtures: { type: "string" },
        out: { type: "string" },
        year: { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`catalog: ${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (!values.fixtures || !values.out) {
    console.error(`catalog: --fixtures and --out are both needed.\n\n${USAGE}`);
    return 2;
  }
  try {
    const result = await buildCatalog({
      fixturesDir: values.fixtures,
      outDir: values.out,
      ...(values.year !== undefined && { year: Number(values.year) }),
    });
    const pages = result.files.filter((file) => file.endsWith(".html"));
    console.log(
      `catalog: wrote ${String(pages.length)} pages and ${String(result.files.length - pages.length)} other files to ${result.outDir}`,
    );
    return 0;
  } catch (error) {
    if (error instanceof BuildError) {
      console.error(`catalog: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
