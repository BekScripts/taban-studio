import { describe, expect, it } from "vitest";

import { studioPort } from "./studio-port.ts";

describe("studioPort", () => {
  it("takes the port of the origin in .env.local", () => {
    const envLocal =
      "# a comment\nSUPABASE_URL=\nSTUDIO_ORIGIN=http://127.0.0.1:20420\n";

    expect(studioPort(undefined, envLocal)).toBe(20420);
  });

  it("prefers the environment to the file, as Next.js does", () => {
    expect(
      studioPort(
        "http://localhost:20430",
        "STUDIO_ORIGIN=http://127.0.0.1:20420\n",
      ),
    ).toBe(20430);
  });

  it.each([
    ["there is no file and no variable", undefined, ""],
    ["the origin is empty", "", ""],
    ["the origin is not a URL", "20420", ""],
    ["the origin names no port", "http://127.0.0.1", ""],
    [
      "the origin is not on this computer",
      "https://studio.taban.example:8443",
      "",
    ],
  ])("is 3000 when %s", (_, variable, envLocal) => {
    expect(studioPort(variable, envLocal)).toBe(3000);
  });
});
