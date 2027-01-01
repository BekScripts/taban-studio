import {
  type ChildProcess,
  execFile,
  execFileSync,
  spawn,
} from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BuildError, type BuildReason } from "./errors.ts";
import type { BuildReport } from "./report.ts";
import { validateWithPython } from "./validate.ts";

// The real spawn, unless a test says what it returns.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

// Some tests run the real uv and the real parser.
vi.setConfig({ testTimeout: 60_000 });

const builder = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(builder, "../../..");
const MINIMAL = join(root, "contracts/examples/valid/minimal.json");
const INVALID = join(root, "contracts/examples/invalid/unknown-field.json");
const INVALID_MESSAGE =
  "The site file is invalid:\n- business.fax: Unknown field 'fax'. Remove it or check the spelling.";

const MIB = 1024 * 1024;
const TOO_MUCH: BuildReason = {
  code: "environment",
  message:
    "Validating the site file failed: the validator printed more than the builder accepts.",
};

/** Text that must never reach a reason. */
const UV_SAYS = "error: uv's own trouble";

/** Found before any test puts a stand-in first on PATH. */
const REAL_UV = execFileSync("/bin/sh", ["-c", "command -v uv"], {
  encoding: "utf8",
}).trim();

let work: string;
let bin: string;

/** Quotes a path for a stand-in's own script. */
const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

const failed = (how: string): BuildReason => ({
  code: "environment",
  message: `Validating the site file failed (${how}).`,
});

/** Puts a shell script first on PATH, as a program of this name. */
async function standIn(name: string, script: string): Promise<void> {
  await writeFile(join(bin, name), `#!/bin/sh\n${script}\n`);
  await chmod(join(bin, name), 0o755);
}

/** Why the validator refused a file: it must refuse it. */
async function reasonsFor(sitePath: string): Promise<readonly BuildReason[]> {
  const error: unknown = await validateWithPython(sitePath).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (error instanceof BuildError) return error.reasons;
  throw new Error("expected a BuildError", { cause: error });
}

/** The process ids a stand-in wrote down. */
async function recordedPids(): Promise<number[]> {
  const files = (await readdir(work)).filter((file) => file.endsWith(".pid"));
  return Promise.all(
    files.map(async (file) => Number(await readFile(join(work, file), "utf8"))),
  );
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-validate-"));
  bin = join(work, "bin");
  await mkdir(bin);
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"] ?? ""}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  // Only a failing test leaves a stand-in running.
  for (const pid of (await recordedPids()).filter(isRunning)) {
    process.kill(pid, "SIGKILL");
  }
  await rm(work, { recursive: true, force: true });
});

describe("the reason a site file is refused", () => {
  it("is exactly the parser's, whatever uv prints, which goes to the builder's stderr", async () => {
    const waiting =
      "INFO Waiting to acquire exclusive lock for `.venv` at `.venv/.lock`";
    await standIn(
      "uv",
      `printf '%s\\n' ${quote(waiting)} ${quote(UV_SAYS)} >&2\nexec ${quote(REAL_UV)} "$@"`,
    );
    const report = join(work, "report.json");

    // The whole command line, to see its real stderr.
    const stderr = await new Promise<string>((done) => {
      execFile(
        process.execPath,
        [
          ...["--import", "@taban/sections/jsx-loader", "src/cli.ts"],
          ...["--site", INVALID, "--media", work, "--out", join(work, "out")],
          ...["--preview", "--report", report],
        ],
        { cwd: builder },
        (_error, _stdout, text) => {
          done(text);
        },
      );
    });

    const content = JSON.parse(await readFile(report, "utf8")) as BuildReport;
    expect(content.outcome).toBe("invalid");
    expect(content.reasons).toEqual([
      { code: "site_file.invalid", message: INVALID_MESSAGE },
    ]);
    expect(stderr).toContain(waiting);
    expect(stderr).toContain(UV_SAYS);
  });
});

describe("the command", () => {
  it("is exactly this one, with the path as one argument", async () => {
    const path = '-it\'s "$HOME" `x` é.json';
    await standIn(
      "uv",
      `printf '%s\\0' "$@" > ${quote(join(work, "arguments"))}\necho '{}'`,
    );

    await validateWithPython(path);

    const sent = await readFile(join(work, "arguments"), "utf8");
    expect(sent.split("\0").slice(0, -1)).toEqual([
      "run",
      "--quiet",
      "/bin/sh",
      "-c",
      'exec python "$@" 2>&3',
      "sh",
      "scripts/validate_site_file.py",
      path,
    ]);
  });

  it("reads a file with an unusual name, and runs nothing from it", async () => {
    await standIn("intruder", `: > ${quote(join(work, "intruded"))}`);
    const folder = join(work, "-a folder's");
    await mkdir(folder);
    const path = join(
      folder,
      '-it\'s "odd" $HOME `intruder` $(intruder) ;intruder; café 花.json',
    );
    await writeFile(path, await readFile(MINIMAL));

    const site = await validateWithPython(path);

    expect(site).toEqual(await validateWithPython(MINIMAL));
    expect(await readdir(work)).not.toContain("intruded");
  });
});

describe("how the validator ends", () => {
  const SAYS = "echo 'the parser said this' >&3";

  it.each<[string, string, BuildReason]>([
    [
      "exit 1 with the parser's words",
      `${SAYS}; exit 1`,
      { code: "site_file.invalid", message: "the parser said this" },
    ],
    [
      "exit 2 with the parser's words",
      `${SAYS}; exit 2`,
      { code: "arguments", message: "the parser said this" },
    ],
    ["exit 1 without a word", "exit 1", failed("1")],
    ["exit 2 without a word", "exit 2", failed("2")],
    ["exit 1 with only white space", "echo ' ' >&3; exit 1", failed("1")],
    ["another exit code", `${SAYS}; exit 3`, failed("3")],
    ["a signal", `${SAYS}; kill -KILL $$`, failed("SIGKILL")],
  ])("%s", async (_ending, script, reason) => {
    await standIn("uv", script);

    expect(await reasonsFor(MINIMAL)).toEqual([reason]);
  });

  it("returns what it printed on exit 0, whatever is on the parser's descriptor", async () => {
    await standIn("uv", `${SAYS}; echo '{"from": "stdout"}'`);

    expect(await validateWithPython(MINIMAL)).toEqual({ from: "stdout" });
  });
});

describe("a uv that does not start", () => {
  it("is not found", async () => {
    vi.stubEnv("PATH", bin);

    expect(await reasonsFor(MINIMAL)).toEqual([
      {
        code: "environment",
        message:
          "Cannot validate the site file: `uv` was not found. Run `make setup` first.",
      },
    ]);
  });

  it("may not be run", async () => {
    await standIn("uv", "exit 0");
    await chmod(join(bin, "uv"), 0o644);
    vi.stubEnv("PATH", bin);

    expect(await reasonsFor(MINIMAL)).toEqual([
      {
        code: "environment",
        message:
          "Cannot validate the site file: `uv` could not be started (EACCES).",
      },
    ]);
  });

  it("is refused before a process exists", async () => {
    // Node throws for this path instead of emitting an error.
    expect(await reasonsFor("a\0b.json")).toEqual([
      {
        code: "environment",
        message:
          "Cannot validate the site file: `uv` could not be started (ERR_INVALID_ARG_VALUE).",
      },
    ]);
  });
});

describe("the error and close events", () => {
  const broken = Object.assign(new Error("no more files"), { code: "EMFILE" });
  const notStarted: BuildReason = {
    code: "environment",
    message:
      "Cannot validate the site file: `uv` could not be started (EMFILE).",
  };

  /** A child that emits what the test tells it to. */
  function fakeChild(withStreams: boolean): EventEmitter & {
    readonly words: PassThrough;
  } {
    const words = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      words,
      pid: undefined,
      exitCode: null,
      signalCode: null,
      stdio: withStreams ? [null, new PassThrough(), null, words] : undefined,
    });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    return child;
  }

  it("answer once, with the error, when close follows it", async () => {
    const child = fakeChild(true);
    const reasons = reasonsFor(MINIMAL);

    child.emit("error", broken);
    child.emit("close", 1, null);

    expect(await reasons).toEqual([notStarted]);
  });

  it("answer once, with the exit, when an error follows it", async () => {
    const child = fakeChild(true);
    const reasons = reasonsFor(MINIMAL);

    child.emit("close", 1, null);
    child.emit("error", broken);

    expect(await reasons).toEqual([failed("1")]);
  });

  it("answer for a child that never had any streams", async () => {
    const child = fakeChild(false);
    const reasons = reasonsFor(MINIMAL);

    child.emit("error", broken);

    expect(await reasons).toEqual([notStarted]);
  });
});

describe("a validator that prints too much", () => {
  /**
   * A stand-in shaped like uv: it starts a worker, which prints this much and
   * then never ends by itself. Both write down their process id.
   */
  async function printing(bytes: number, descriptor: 1 | 3): Promise<void> {
    const worker = [
      `echo $$ > ${quote(join(work, "worker.pid"))}`,
      `head -c ${String(bytes)} /dev/zero | tr '\\0' x >&${String(descriptor)}`,
      "exec tail -f /dev/null",
    ].join("\n");
    await standIn("worker", worker);
    await standIn(
      "uv",
      `echo $$ > ${quote(join(work, "uv.pid"))}\nworker &\nwait`,
    );
  }

  it.each<[string, 1 | 3, number]>([
    ["the site file", 1, 64 * MIB],
    ["the parser's words", 3, MIB],
  ])(
    "for %s is stopped, with a fixed reason and no process left",
    async (_what, descriptor, limit) => {
      await printing(limit + 1, descriptor);

      expect(await reasonsFor(MINIMAL)).toEqual([TOO_MUCH]);

      const pids = await recordedPids();
      expect(pids).toHaveLength(2);
      // The system clears away an orphan a moment after it is killed.
      await vi.waitFor(() => {
        expect(pids.filter(isRunning)).toEqual([]);
      });
    },
  );

  it("may say exactly as much as the limit", async () => {
    await standIn(
      "uv",
      `head -c ${String(MIB)} /dev/zero | tr '\\0' x >&3\nexit 1`,
    );

    const [reason] = await reasonsFor(MINIMAL);

    expect(reason?.code).toBe("site_file.invalid");
    expect(reason?.message).toHaveLength(MIB);
  });
});
