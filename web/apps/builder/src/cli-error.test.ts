/**
 * The build report when the builder fails in a way it did not expect: in a
 * file of its own, because the build is replaced with one that throws.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { main } from "./cli.ts";

vi.mock("./build.ts", () => ({
  buildSite: () => Promise.reject(new TypeError("an unexpected failure")),
}));

let work: string;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-builder-cli-error-"));
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe("the build report", () => {
  it("records an unexpected error, then throws it on", async () => {
    const report = join(work, "report.json");

    await expect(
      main([
        ...["--site", "site.json", "--media", work, "--out", join(work, "out")],
        ...["--preview", "--report", report],
      ]),
    ).rejects.toThrow(new TypeError("an unexpected failure"));
    expect(JSON.parse(await readFile(report, "utf8"))).toEqual({
      outcome: "error",
      reasons: [
        { code: "internal", message: "TypeError: an unexpected failure" },
      ],
      stand_ins: [],
      files: [],
    });
  });
});
