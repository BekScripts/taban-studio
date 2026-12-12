import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const self = fileURLToPath(import.meta.url);

/** Every TypeScript source in the package's src/ and scripts/. */
function sources(): string[] {
  return ["src", "scripts"].flatMap((folder) =>
    readdirSync(`${packageDir}${folder}`, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => `${packageDir}${folder}/${file}`),
  );
}

describe("the package's sources", () => {
  it("never set raw HTML", () => {
    const offenders = sources().filter(
      (file) =>
        file !== self &&
        readFileSync(file, "utf8").includes("dangerouslySetInnerHTML"),
    );

    expect(offenders).toEqual([]);
  });
});
