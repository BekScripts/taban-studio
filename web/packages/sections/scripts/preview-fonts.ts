/**
 * Fonts for the two preview pages: copies every font file the library ships
 * into a `fonts/` folder beside the preview file, and returns a resolver
 * that names them by relative address. The previews then show the real
 * fonts when opened as files, with no server.
 */
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import { FONT_FILES, fontFilePath } from "../src/fonts.ts";
import type { FontResolver } from "../src/fonts.ts";

export async function copyPreviewFonts(out: string): Promise<FontResolver> {
  const folder = join(dirname(out), "fonts");
  await mkdir(folder, { recursive: true });
  for (const file of FONT_FILES) {
    await copyFile(fontFilePath(file), join(folder, `${file}.woff2`));
  }
  return (file) => `fonts/${file}.woff2`;
}
