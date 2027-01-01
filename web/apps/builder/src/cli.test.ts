import { readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { main } from "./cli.ts";
import type { BuildReport } from "./report.ts";

// The report tests run whole builds, Python validation included.
vi.setConfig({ testTimeout: 60_000 });

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FULL = join(root, "contracts/examples/valid/full.json");
const MINIMAL = join(root, "contracts/examples/valid/minimal.json");

/** Shared with the API's rule (`taban_domain`), so the two can't drift apart. */
const ADDRESSES = JSON.parse(
  readFileSync(join(root, "fixtures/publish-addresses.json"), "utf8"),
) as {
  readonly addresses: readonly {
    readonly address: string;
    readonly accepted: boolean;
  }[];
  readonly known_differences: readonly {
    readonly address: string;
    readonly api: boolean;
    readonly builder: boolean;
  }[];
};

let work: string;
let count = 0;

/** Fresh paths for one run: an empty media folder, an output, a report. */
function paths(): { media: string; out: string; report: string } {
  count += 1;
  return {
    media: work,
    out: join(work, `out-${String(count)}`),
    report: join(work, `report-${String(count)}.json`),
  };
}

async function readReport(path: string): Promise<BuildReport> {
  return JSON.parse(await readFile(path, "utf8")) as BuildReport;
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-builder-cli-"));
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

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

describe("the shared address table", () => {
  it("differs only where the API accepts an address the builder refuses", () => {
    expect(ADDRESSES.known_differences).not.toEqual([]);
    for (const { address, api, builder } of ADDRESSES.known_differences) {
      expect({ address, api, builder }).toEqual({
        address,
        api: true,
        builder: false,
      });
    }
  });

  it("has the builder refuse every xn-- name", () => {
    const names = [
      ...ADDRESSES.addresses.map((row) => [row.address, row.accepted] as const),
      ...ADDRESSES.known_differences.map(
        (row) => [row.address, row.builder] as const,
      ),
    ].filter(([address]) => /xn--/i.test(address));

    expect(names.map(([address]) => address)).toEqual(
      expect.arrayContaining([
        "https://xn--a.example",
        "https://xn--bmb03y.example",
        "https://xn--bcher-kva.example",
      ]),
    );
    expect(names.filter(([, accepted]) => accepted)).toEqual([]);
  });
});

describe("a preview build's --base-url", () => {
  // On purpose: a preview is never published, so only a publish build refuses
  // these names. Each is one that every Node version can parse.
  it.each([
    "https://xn--bcher-kva.example",
    "https://XN--BCHER-KVA.example",
    "http://shop.xn--bcher-kva.example/shop/",
  ])("may still be an xn-- name: %s", async (address) => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { media, out } = paths();

    // As below, the year stops the build straight after an accepted address.
    const code = await main([
      ...["--site", MINIMAL, "--media", media, "--out", out, "--preview"],
      ...["--base-url", address, "--year", "1"],
    ]);

    expect(code).toBe(1);
    expect(error.mock.calls).toEqual([
      ["build-site: --year 1 is not a four-digit year."],
    ]);
  });
});

describe("a publish build's --base-url", () => {
  it.each([
    ...ADDRESSES.addresses.map((row) => [row.address, row.accepted] as const),
    ...ADDRESSES.known_differences.map(
      (row) => [row.address, row.builder] as const,
    ),
  ])("gets the shared table's answer: %j, %s", async (address, accepted) => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { media, out } = paths();

    // The year is checked straight after the address, so a bad one stops an
    // accepted address before any real work.
    const code = await main([
      ...["--site", MINIMAL, "--media", media, "--out", out],
      ...["--base-url", address, "--year", "1"],
    ]);

    expect(code).toBe(1);
    expect(error.mock.calls).toEqual([
      [
        accepted
          ? "build-site: --year 1 is not a four-digit year."
          : "build-site: --base-url must be exactly an https:// address and its host to publish, such as https://example.com: no path, query, fragment, user name or password, and no international (xn--) name.",
      ],
    ]);
  });

  it.each([
    "https://fictional-falls.example:8443",
    "https://fictional-falls.example.",
  ])("%s builds a whole site at that address", async (address) => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { media, out } = paths();

    const code = await main([
      ...["--site", MINIMAL, "--media", media, "--out", out],
      ...["--base-url", address, "--year", "2026"],
    ]);

    expect(code).toBe(0);
    expect(await readFile(join(out, "sitemap.xml"), "utf8")).toContain(
      `<loc>${address}/</loc>`,
    );
    expect(await readFile(join(out, "index.html"), "utf8")).toContain(
      `<link rel="canonical" href="${address}/"`,
    );
  });
});

describe("broken links", () => {
  /** The minimal sample asking for quotes with no quote form: "#quote" leads nowhere. */
  async function quoteWithNoForm(): Promise<string> {
    const site = JSON.parse(await readFile(MINIMAL, "utf8")) as {
      primary_action: string;
    };
    site.primary_action = "quote";
    const path = join(work, "quote-with-no-form.json");
    await writeFile(path, JSON.stringify(site));
    return path;
  }
  const reason = {
    code: "link.broken",
    location: "pages[0]",
    message:
      'The address "#quote" on / names "#quote", but no element on its own page has that id.',
  };

  it("refuse a publish build in the report, and only count them in the output", async () => {
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", await quoteWithNoForm(), "--media", media, "--out", out],
      ...["--base-url", "https://fictional-falls.example", "--report", report],
    ]);

    expect(code).toBe(1);
    const content = await readReport(report);
    expect(content.outcome).toBe("refused");
    expect(content.reasons).toEqual([reason]);
    expect(error.mock.calls).toEqual([
      [
        "build-site: Cannot publish: 1 broken link on the pages; the build report lists each. Fix them, or pass --preview to build with them listed as notes.",
      ],
    ]);
  });

  it("are a finished preview's notes in the report, never in the output folder or the output", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", await quoteWithNoForm(), "--media", media, "--out", out],
      ...["--preview", "--report", report],
    ]);

    expect(code).toBe(0);
    const content = await readReport(report);
    expect(content.outcome).toBe("built");
    expect(content.reasons).toEqual([reason]);
    const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
    expect(printed).toContain(
      "build-site: 1 broken link would refuse a publish build; the report lists them",
    );
    expect(printed).not.toContain("#quote");
    for (const file of await readdir(out, { recursive: true })) {
      const text = await readFile(join(out, file)).catch(() => Buffer.from(""));
      expect(text.toString("latin1"), file).not.toContain(reason.message);
    }
  });
});

describe("the build report", () => {
  it("lists every file written, with its size, for a finished build", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", MINIMAL, "--media", media, "--out", out],
      ...["--preview", "--year", "2026", "--report", report],
    ]);

    expect(code).toBe(0);
    const content = await readReport(report);
    expect(content.outcome).toBe("built");
    expect(content.reasons).toEqual([]);
    expect(content.stand_ins).toEqual([]);
    const written = content.files.map((file) => file.path);
    expect(written).toContain("index.html");
    expect(written).toEqual([...written].sort());
    for (const file of content.files) {
      expect(file.bytes).toBeGreaterThan(0);
    }
  });

  it("refuses a placeholder in a publish build, naming where it is", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", FULL, "--media", media, "--out", out],
      ...["--base-url", "https://fictional-falls.example", "--report", report],
    ]);

    expect(code).toBe(1);
    expect(await readReport(report)).toEqual({
      outcome: "refused",
      reasons: [
        {
          code: "placeholder",
          location: "business.service_areas[2]",
          message:
            "Cannot publish: business.service_areas[2] is a placeholder (Owner to confirm the third service area). Fill it in, or pass --preview to build with placeholders shown.",
        },
      ],
      stand_ins: [],
      files: [],
    });
  });

  it("refuses a preview build whose media is missing, naming each file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", FULL, "--media", media, "--out", out],
      ...["--preview", "--report", report],
    ]);

    expect(code).toBe(1);
    const content = await readReport(report);
    expect(content.outcome).toBe("refused");
    expect(new Set(content.reasons.map((reason) => reason.code))).toEqual(
      new Set(["media.missing"]),
    );
  });

  it("lists the stand-ins of a preview build with --stand-ins", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", FULL, "--media", media, "--out", out],
      ...["--preview", "--stand-ins", "--year", "2026", "--report", report],
    ]);

    expect(code).toBe(0);
    const content = await readReport(report);
    expect(content.outcome).toBe("built");
    expect(content.stand_ins).toContainEqual({
      media: "van-photo",
      storage_key: "examples/fictional-falls/van.jpg",
    });
  });

  it("calls stand-ins without --preview invalid", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { media, out, report } = paths();

    const code = await main([
      ...["--site", FULL, "--media", media, "--out", out],
      ...["--base-url", "https://fictional-falls.example", "--stand-ins"],
      ...["--report", report],
    ]);

    expect(code).toBe(1);
    expect(await readReport(report)).toMatchObject({
      outcome: "invalid",
      reasons: [{ code: "arguments" }],
    });
  });

  it("builds for a preview link with --preview-link, and only with --preview", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { media, out, report } = paths();
    const shared = ["--site", FULL, "--media", media, "--out", out];

    expect(
      await main([
        ...shared,
        ...["--base-url", "https://fictional-falls.example", "--preview-link"],
        ...["--report", report],
      ]),
    ).toBe(1);
    expect(await readReport(report)).toMatchObject({
      outcome: "invalid",
      reasons: [{ code: "arguments" }],
    });

    expect(
      await main([
        ...shared,
        ...["--preview", "--stand-ins", "--preview-link", "--year", "2026"],
      ]),
    ).toBe(0);
    expect(await readFile(join(out, "_headers"), "utf8")).toContain(
      "Referrer-Policy: no-referrer",
    );
  });

  it("is written when a needed option is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { report } = paths();

    expect(await main(["--site", FULL, "--report", report])).toBe(2);
    expect(await readReport(report)).toMatchObject({
      outcome: "invalid",
      reasons: [{ code: "arguments" }],
    });
  });

  it("calls an invalid site file invalid, with the parser's message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { media, out, report } = paths();
    const invalid = join(root, "contracts/examples/invalid/unknown-field.json");

    const code = await main([
      ...["--site", invalid, "--media", media, "--out", out],
      ...["--preview", "--report", report],
    ]);

    expect(code).toBe(1);
    const content = await readReport(report);
    expect(content.outcome).toBe("invalid");
    expect(content.reasons).toEqual([
      expect.objectContaining({ code: "site_file.invalid" }),
    ]);
    expect(content.reasons[0]?.message).toMatch(/^The site file is invalid:/);
  });
});
