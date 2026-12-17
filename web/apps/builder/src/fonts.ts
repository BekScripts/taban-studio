/**
 * The site's fonts, from the section library's packages to the output
 * folder: each file copied under a hashed name into `fonts/`, and a
 * resolver that tells `renderPage` where it went. A site gets only the
 * files its theme uses, and loads them from its own folder (ADR 0012).
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { fontFilePath } from "@solise/sections";
import type { FontFile, FontResolver } from "@solise/sections";

import { BuildError } from "./errors.ts";
import type { OutputFile } from "./media.ts";

/** The folder inside the output that holds every font file. */
const FONT_FOLDER = "fonts";

export interface PreparedFonts {
  readonly files: readonly OutputFile[];
  readonly resolveFont: FontResolver;
}

/**
 * Reads the given font files and names each by a hash of its bytes, so a
 * host may cache it forever.
 */
export async function prepareFonts(
  fontFiles: readonly FontFile[],
): Promise<PreparedFonts> {
  const files: OutputFile[] = [];
  const addresses = new Map<FontFile, string>();
  for (const file of fontFiles) {
    const bytes = await readFile(fontFilePath(file));
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
    const path = `${FONT_FOLDER}/${file}-${hash}.woff2`;
    files.push({ path, bytes });
    addresses.set(file, `/${path}`);
  }
  return {
    files,
    resolveFont(file) {
      const address = addresses.get(file);
      if (address === undefined) {
        throw new BuildError(
          `The font ${file} was not prepared for this build.`,
        );
      }
      return address;
    },
  };
}
