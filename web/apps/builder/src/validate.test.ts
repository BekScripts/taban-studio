import {
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
  execFile,
  execFileSync,
  spawn,
} from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  chmod,
  type FileHandle,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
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
const { spawn: realSpawn } =
  await vi.importActual<typeof import("node:child_process")>(
    "node:child_process",
  );

// Some tests run the real uv and the real parser.
vi.setConfig({ testTimeout: 60_000 });

const builder = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(builder, "../../..");
const MINIMAL = join(root, "contracts/examples/valid/minimal.json");
const INVALID = join(root, "contracts/examples/invalid/unknown-field.json");
const INVALID_MESSAGE =
  "The site file is invalid:\n- business.fax: Unknown field 'fax'. Remove it or check the spelling.";

const MIB = 1024 * 1024;

/** Text that must never reach a reason. */
const UV_SAYS = "error: uv's own trouble";

/** Found before any test puts a stand-in first on PATH. */
const REAL_UV = execFileSync("/bin/sh", ["-c", "command -v uv"], {
  encoding: "utf8",
}).trim();

const environment = (message: string): BuildReason => ({
  code: "environment",
  message,
});
const failed = (code: number): BuildReason =>
  environment(`Validating the site file failed (${String(code)}).`);
const NOT_FOUND = environment(
  "Cannot validate the site file: `uv` was not found. Run `make setup` first.",
);
const TOO_MUCH = environment(
  "Validating the site file failed: the validator printed more than the builder accepts.",
);
const NO_EXIT_CODE = environment(
  "Validating the site file failed: the validator ended without an exit code.",
);

/** Quotes a path for a stand-in's own script. */
const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

let work: string;
let bin: string;
/** While this is open, a stand-in told to stay does. Closing it ends them all. */
let hold: FileHandle;
/** What the test itself started, to stop when it is over. */
let ours: ChildProcess[];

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

/**
 * A named pipe that stand-ins hold open while they live. Each writes a line
 * when it starts, and its end comes only when every one of them has ended.
 */
interface Watch {
  /** What a stand-in's script starts with, to be watched. */
  readonly join: (name: string) => string;
  /** The next stand-in's line. */
  readonly started: () => Promise<string>;
  /** Settles when no stand-in is left. */
  readonly ended: Promise<unknown>;
}

function watch(): Watch {
  const pipe = join(work, "alive");
  execFileSync("mkfifo", [pipe]);
  const reader = realSpawn("cat", [pipe], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  ours.push(reader);
  const lines = createInterface({ input: reader.stdout });
  const ended = once(reader.stdout, "end");
  const iterator = lines[Symbol.asyncIterator]();
  return {
    join: (name) => `${holding()}\nexec 5> ${quote(pipe)}\necho ${name} >&5`,
    started: async () => {
      const line = await iterator.next();
      return line.done === true ? "nobody" : line.value;
    },
    ended,
  };
}

/** What lets a stand-in stay: opened before it says that it has started. */
const holding = (): string => `exec 7< ${quote(join(work, "hold"))}`;
/** What it then does last, to stay until the test is over. */
const STAY = "exec cat <&7 > /dev/null";

/**
 * Stand-ins shaped like uv and python: uv starts a worker, and either waits
 * for it or does `after`. Both are watched.
 */
async function uvWithWorker(
  watched: Watch,
  worker: string,
  after = "wait",
): Promise<void> {
  await standIn("worker", `${watched.join("worker")}\n${worker}\n${STAY}`);
  await standIn("uv", `${watched.join("uv")}\nworker &\n${after}`);
}

/** A process that answers each line, so that a test can prove it still runs. */
function bystander(detached: boolean): ChildProcessWithoutNullStreams {
  const other = realSpawn("cat", [], { detached });
  ours.push(other);
  return other;
}

async function answers(other: ChildProcessWithoutNullStreams): Promise<void> {
  const answer = once(other.stdout, "data");
  other.stdin.write("still here\n");
  expect(String((await answer)[0])).toBe("still here\n");
}

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "taban-validate-"));
  bin = join(work, "bin");
  await mkdir(bin);
  execFileSync("mkfifo", [join(work, "hold")]);
  ours = [];
  hold = await open(join(work, "hold"), "r+");
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"] ?? ""}`);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(spawn).mockReset().mockImplementation(realSpawn);
  vi.unstubAllEnvs();
  await hold.close();
  for (const child of ours) child.kill();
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
      const child = execFile(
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
      ours.push(child);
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
  it("is exactly this one, in a group of its own and with no shell option", async () => {
    await standIn("uv", "echo '{}'");

    await validateWithPython("/a site/file.json");

    expect(vi.mocked(spawn).mock.calls).toEqual([
      [
        "/bin/sh",
        [
          "-c",
          [
            '( "$@" 4<&- 5>&- 6>&2; echo "$?" >&5 ) &',
            "exec 5>&-",
            "read -r _ <&4",
            "kill -KILL 0",
          ].join("\n"),
          "sh",
          "uv",
          "run",
          "--quiet",
          "/bin/sh",
          "-c",
          'exec python "$@" 2>&3',
          "sh",
          "scripts/validate_site_file.py",
          "/a site/file.json",
        ],
        {
          cwd: root,
          detached: true,
          stdio: ["ignore", "pipe", "inherit", "pipe", "pipe", "pipe"],
        },
      ],
    ]);
  });

  it("gives uv exactly these arguments, with the path as one of them", async () => {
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

  it("leaves python the builder's stderr, which shows when it has ended", async () => {
    // uv's part of the command, run as it is, with a python that is ours.
    await standIn("uv", 'shift 2\nexec "$@"');
    await standIn("python", "echo 'python has it' >&6\necho '{}'");

    const child = execFile(
      process.execPath,
      [
        ...["--import", "@taban/sections/jsx-loader", "src/cli.ts"],
        ...["--site", MINIMAL, "--media", work, "--out", join(work, "out")],
        "--preview",
      ],
      { cwd: builder },
    );
    ours.push(child);
    let stderr = "";
    child.stderr?.on("data", (text: string) => (stderr += text));
    await once(child, "close");

    expect(stderr).toContain("python has it\n");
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
    ["exit 1 without a word", "exit 1", failed(1)],
    ["exit 2 without a word", "exit 2", failed(2)],
    ["exit 1 with only white space", "echo ' ' >&3; exit 1", failed(1)],
    ["another exit code", `${SAYS}; exit 3`, failed(3)],
    ["a signal", `${SAYS}; kill -KILL $$`, failed(137)],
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

    expect(await reasonsFor(MINIMAL)).toEqual([NOT_FOUND]);
  });

  it("may not be run", async () => {
    await standIn("uv", "exit 0");
    await chmod(join(bin, "uv"), 0o644);
    vi.stubEnv("PATH", bin);

    // bash says 126, and dash, which is /bin/sh on Debian, says 127.
    const reasons = await reasonsFor(MINIMAL);
    expect(reasons).toHaveLength(1);
    expect([failed(126), NOT_FOUND]).toContainEqual(reasons[0]);
  });

  it("is refused before a process exists", async () => {
    // Node throws for this path instead of emitting an error.
    expect(await reasonsFor("a\0b.json")).toEqual([
      environment(
        "Cannot validate the site file: `uv` could not be started (ERR_INVALID_ARG_VALUE).",
      ),
    ]);
  });

  it("has no supervisor to start it", async () => {
    vi.mocked(spawn).mockImplementationOnce((_file, args, options) =>
      realSpawn(join(work, "no-such-shell"), args, options),
    );

    expect(await reasonsFor(MINIMAL)).toEqual([
      environment(
        "Cannot validate the site file: `uv` could not be started (ENOENT).",
      ),
    ]);
  });
});

describe("the supervisor's report", () => {
  /** Runs another supervisor script in the real one's place. */
  function supervisor(script: string): void {
    vi.mocked(spawn).mockImplementationOnce((file, _args, options) =>
      realSpawn(file, ["-c", script], options),
    );
  }

  it.each([
    ["two lines", String.raw`printf '0\n0\n' >&5`],
    ["text after the line", String.raw`printf '0\n0' >&5`],
    ["an empty line", "echo >&5"],
    ["four digits", "echo 1000 >&5"],
    ["a word", "echo zero >&5"],
    ["a sign", "echo -1 >&5"],
    ["a space", "echo '0 ' >&5"],
    ["a flood", "head -c 100000 /dev/zero >&5"],
    ["no line before the pipe ends", "exec 5>&-"],
    ["no line end", "printf 0 >&5; exec 5>&-"],
  ])("is refused when it is %s", async (_what, script) => {
    // Like the real one, it then stays until the builder kills it.
    supervisor(`echo '{}'\n${script}\nread -r _ <&4`);

    expect(await reasonsFor(MINIMAL)).toEqual([NO_EXIT_CODE]);
  });

  it("is missing when the supervisor ends by itself, whoever still holds its pipes", async () => {
    supervisor(`echo '{}'\n${holding()}\n(${STAY}) &\nexit 0`);

    expect(await reasonsFor(MINIMAL)).toEqual([NO_EXIT_CODE]);
  });

  it("can't come from what uv runs, which has neither of the supervisor's pipes", async () => {
    await standIn(
      "uv",
      [
        "(echo 0 >&5) 2> /dev/null && echo 'has the report' >&3",
        "(exec 0<&4) 2> /dev/null && echo 'has the lifeline' >&3",
        "echo 'the parser said this' >&3",
        "exit 1",
      ].join("\n"),
    );

    expect(await reasonsFor(MINIMAL)).toEqual([
      { code: "site_file.invalid", message: "the parser said this" },
    ]);
  });
});

describe("the events of a supervisor", () => {
  const broken = Object.assign(new Error("no more files"), { code: "EMFILE" });
  const notStarted = environment(
    "Cannot validate the site file: `uv` could not be started (EMFILE).",
  );
  const PID = 4_000_000;

  /** One that emits what the test tells it to, and is never a real process. */
  function fakeSupervisor(withStreams = true) {
    const streams = {
      stdout: new PassThrough(),
      words: new PassThrough(),
      lifeline: new PassThrough(),
      report: new PassThrough(),
    };
    const { stdout, words, lifeline, report } = streams;
    const child = Object.assign(new EventEmitter(), {
      ...streams,
      pid: PID,
      exitCode: null as number | null,
      signalCode: null,
      stdio: withStreams
        ? [null, stdout, null, words, lifeline, report]
        : undefined,
    });
    vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
    return child;
  }

  /** Sends the report, and waits until the builder has read it all. */
  async function send(report: PassThrough, line: string): Promise<void> {
    const read = once(report, "end");
    report.end(line);
    await read;
  }

  /** Whether the builder has answered, once it has had every chance to. */
  async function hasAnswered(answer: Promise<unknown>): Promise<boolean> {
    let answered = false;
    void answer.then(() => (answered = true));
    await new Promise((turn) => setImmediate(turn));
    return answered;
  }

  it("answer with an error only after close, and once", async () => {
    const child = fakeSupervisor();
    const reasons = reasonsFor(MINIMAL);

    child.emit("error", broken);
    expect(await hasAnswered(reasons)).toBe(false);
    child.emit("close");
    child.emit("error", new Error("too late"));

    expect(await reasons).toEqual([notStarted]);
  });

  it("answer with an exit code only after close, and once", async () => {
    vi.spyOn(process, "kill").mockReturnValue(true);
    const child = fakeSupervisor();
    const reasons = reasonsFor(MINIMAL);

    await send(child.report, "1\n");
    expect(await hasAnswered(reasons)).toBe(false);
    child.emit("close");
    child.emit("error", broken);

    expect(await reasons).toEqual([failed(1)]);
  });

  it("answer for one that never had any streams to close", async () => {
    const child = fakeSupervisor(false);
    const reasons = reasonsFor(MINIMAL);

    child.emit("error", broken);

    expect(await reasons).toEqual([notStarted]);
  });

  it("have its group killed once it reports, by one signal to that group", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const child = fakeSupervisor();
    const reasons = reasonsFor(MINIMAL);

    await send(child.report, "1\n");
    child.emit("close");
    await reasons;

    expect(kill.mock.calls).toEqual([[-PID, "SIGKILL"]]);
  });

  it.each<[string, (child: ReturnType<typeof fakeSupervisor>) => unknown]>([
    ["a report", (child) => send(child.report, "1\n")],
    ["no report", (child) => send(child.report, "")],
    [
      "too much output",
      async (child) => {
        child.words.write(Buffer.alloc(MIB + 1));
        await once(child.words, "close");
      },
    ],
  ])(
    "never have a signal sent after its exit: %s",
    async (_what, afterwards) => {
      const kill = vi.spyOn(process, "kill").mockReturnValue(true);
      const child = fakeSupervisor();
      const reasons = reasonsFor(MINIMAL);

      // Node sets the code first, as here. The pipes are still to be read.
      child.exitCode = 0;
      await afterwards(child);
      child.emit("exit", 0, null);
      child.emit("close");
      await reasons;

      expect(kill).not.toHaveBeenCalled();
    },
  );

  it.each(["ESRCH", "EPERM"])(
    "answer as usual when the group has just ended by itself (%s)",
    async (code) => {
      vi.spyOn(process, "kill").mockImplementation(() => {
        throw Object.assign(new Error("kill"), { code });
      });
      const child = fakeSupervisor();
      const reasons = reasonsFor(MINIMAL);

      await send(child.report, "1\n");
      child.emit("close");

      expect(await reasons).toEqual([failed(1)]);
    },
  );
});

describe("what the validator leaves behind", () => {
  it.each<[string, string, BuildReason]>([
    ["a finish", "", failed(1)],
    [
      "more of the parser's words than the limit",
      `head -c ${String(MIB + 1)} /dev/zero | tr '\\0' x >&3`,
      TOO_MUCH,
    ],
    [
      "more of the site file than the limit",
      `head -c ${String(64 * MIB + 1)} /dev/zero | tr '\\0' x`,
      TOO_MUCH,
    ],
  ])(
    "ends with %s, and nothing else does",
    async (_ending, worker, expected) => {
      const inOurGroup = bystander(false);
      const inItsOwn = bystander(true);
      const watched = watch();
      // A finish is a uv that exits, and the rest a uv that waits for ever.
      const go = join(work, "go");
      execFileSync("mkfifo", [go]);
      await uvWithWorker(
        watched,
        `${expected === TOO_MUCH ? "" : `echo > ${quote(go)}\n`}${worker}`,
        expected === TOO_MUCH ? "wait" : `read -r _ < ${quote(go)}\nexit 1`,
      );

      const reasons = reasonsFor(MINIMAL);

      expect([await watched.started(), await watched.started()].sort()).toEqual(
        ["uv", "worker"],
      );
      expect(await reasons).toEqual([expected]);
      await watched.ended;
      await answers(inOurGroup);
      await answers(inItsOwn);
    },
  );

  it("costs none of the site file or the parser's words", async () => {
    const watched = watch();
    const many = 5 * MIB;
    const fill = (bytes: number): string =>
      `head -c ${String(bytes)} /dev/zero | tr '\\0' x`;
    await uvWithWorker(
      watched,
      "",
      `printf '{"text": "'; ${fill(many)}; printf '"}'`,
    );

    const site = await validateWithPython(MINIMAL);

    expect(site).toEqual({ text: "x".repeat(many) });
    await watched.ended;

    // Exactly as much as the limit, too.
    await standIn("uv", `worker &\n${fill(MIB)} >&3\nexit 1`);
    await standIn("worker", `${holding()}\n${STAY}`);
    expect(await reasonsFor(MINIMAL)).toEqual([
      { code: "site_file.invalid", message: "x".repeat(MIB) },
    ]);
  });

  it.each(["SIGKILL", "SIGTERM", "SIGINT", "SIGHUP"] as const)(
    "ends when the builder alone is stopped by %s, and nothing else does",
    async (signal) => {
      const inItsOwn = bystander(true);
      const watched = watch();
      await uvWithWorker(watched, "");
      const child = realSpawn(
        process.execPath,
        [
          ...["--import", "@taban/sections/jsx-loader", "src/cli.ts"],
          ...["--site", MINIMAL, "--media", work, "--out", join(work, "out")],
          "--preview",
        ],
        { cwd: builder, stdio: "ignore" },
      );
      ours.push(child);
      const closed = once(child, "close");
      await watched.started();
      await watched.started();

      child.kill(signal);

      expect(await closed).toEqual([null, signal]);
      await watched.ended;
      await answers(inItsOwn);
    },
  );
});
