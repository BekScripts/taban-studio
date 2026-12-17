/**
 * Writing an output folder all at once: the files go into a temporary
 * folder beside it, which is renamed into place only when every file is
 * written. A failure leaves the output folder as it was.
 */
import { mkdir, mkdtemp, readdir, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { writeFiles } from "./media.ts";
import type { OutputFile } from "./media.ts";

/** Whether a folder holds nothing, or is not there at all. */
export async function isEmptyOrAbsent(folder: string): Promise<boolean> {
  try {
    return (await readdir(folder)).length === 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw error;
  }
}

/**
 * Writes the files as the whole content of `outDir`. A folder already there
 * is replaced: it is moved aside first and removed only after the new one
 * is in place, and moved back if the swap fails. Callers that must not
 * replace a folder check `isEmptyOrAbsent` first.
 */
export async function writeOutput(
  outDir: string,
  files: readonly OutputFile[],
): Promise<void> {
  await mkdir(dirname(outDir), { recursive: true });
  const staging = await mkdtemp(join(dirname(outDir), `.${basename(outDir)}-`));
  try {
    await writeFiles(staging, files);
    await moveIntoPlace(staging, outDir);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

async function moveIntoPlace(staging: string, outDir: string): Promise<void> {
  if (await isEmptyOrAbsent(outDir)) {
    await rmdir(outDir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    await rename(staging, outDir);
    return;
  }
  const old = `${staging}-old`;
  await rename(outDir, old);
  try {
    await rename(staging, outDir);
  } catch (error) {
    await rename(old, outDir);
    throw error;
  }
  await rm(old, { recursive: true, force: true });
}
