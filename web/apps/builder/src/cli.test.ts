import { afterEach, describe, expect, it, vi } from "vitest";

import { main } from "./cli.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the command line", () => {
  it("explains itself when a needed option is missing", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    expect(await main(["--site", "site.json"])).toBe(2);
    expect(error.mock.calls[0]?.[0]).toContain(
      "--site, --media and --out are all needed",
    );
  });

  it("refuses an option it does not know", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    expect(await main(["--sandbox"])).toBe(2);
    expect(error.mock.calls[0]?.[0]).toContain("Usage: build-site");
  });

  it("prints a stopped build's reason, without a stack trace, and exits 1", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const code = await main([
      "--site",
      "site.json",
      "--media",
      "media",
      "--out",
      "out",
    ]);

    expect(code).toBe(1);
    expect(error.mock.calls).toEqual([
      [
        "build-site: A publish build needs --base-url (the site's address, for sitemap.xml). Use --preview to build without one.",
      ],
    ]);
  });

  it("prints the usage for --help", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    expect(await main(["--help"])).toBe(0);
    expect(log.mock.calls[0]?.[0]).toContain("--base-url <address>");
  });
});
