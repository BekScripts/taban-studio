import { ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHROME_CANDIDATES,
  Tab,
  closeChrome,
  findChrome,
  launchChrome,
} from "./index";
import type { ChromeProcess } from "./index";

vi.mock(import("node:child_process"), async (original) => ({
  ...(await original()),
  spawn: vi.fn(),
}));
vi.mock(import("node:fs/promises"), async (original) => {
  const real = await original();
  return { ...real, rm: vi.fn(real.rm) };
});
// Vitest's fake clock leaves this module real; without this, a fixed sleep
// before the profile is deleted would look like waiting for Chrome to exit.
vi.mock(import("node:timers/promises"), async (original) => ({
  ...(await original()),
  setTimeout: <T>(delay?: number, value?: T) =>
    new Promise<T>((done) => {
      globalThis.setTimeout(() => {
        done(value as T);
      }, delay);
    }),
}));

/** A child process that was never started: it records signals, and exits when told to. */
class FakeChild extends ChildProcess {
  override readonly pid = 4242;
  override exitCode: number | null = null;
  override signalCode: NodeJS.Signals | null = null;
  readonly signals: unknown[] = [];
  /** The signal that makes it exit at once, if any. */
  readonly #diesOn: NodeJS.Signals | undefined;

  constructor(diesOn?: NodeJS.Signals) {
    super();
    this.#diesOn = diesOn;
  }

  override kill(signal?: NodeJS.Signals | number): boolean {
    this.signals.push(signal);
    if (signal === this.#diesOn) this.exit(null, this.#diesOn);
    return true;
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
  }
}

/** `launchChrome`, with `child` standing in for Chrome and a file in the profile. */
async function launchFake(
  child: FakeChild,
  args?: readonly string[],
): Promise<ChromeProcess> {
  vi.mocked(spawn).mockReturnValue(child);
  const chrome = await launchChrome("/opt/chrome", 9347, {
    profilePrefix: "taban-chrome-test-",
    ...(args === undefined ? {} : { args }),
  });
  profiles.push(chrome.profile);
  await writeFile(join(chrome.profile, "Local State"), "{}");
  return chrome;
}

const profiles: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  vi.useRealTimers();
  for (const profile of profiles.splice(0)) {
    await rm(profile, { recursive: true, force: true });
  }
  vi.clearAllMocks();
});

describe("findChrome", () => {
  it("takes the first candidate that exists", () => {
    const second = CHROME_CANDIDATES[1] ?? "";

    expect(findChrome(undefined, (path) => path === second)).toBe(second);
  });

  it("takes a given path only if it exists", () => {
    expect(findChrome("/opt/chrome", () => true)).toBe("/opt/chrome");
    expect(findChrome("/opt/chrome", () => false)).toBeUndefined();
  });

  it("answers undefined when no Chrome is installed", () => {
    expect(findChrome(undefined, () => false)).toBeUndefined();
  });
});

describe("Tab", () => {
  it("can be subclassed, keeping open() typed to the subclass", () => {
    class Measuring extends Tab {
      measure(): string {
        return "measured";
      }
    }
    const open: (port: number) => Promise<Measuring> = (port) =>
      Measuring.open(port);

    expect(typeof open).toBe("function");
  });
});

describe("launchChrome", () => {
  it("turns off background networking and the component updater", async () => {
    await launchFake(new FakeChild());

    const args = vi.mocked(spawn).mock.lastCall?.[1];
    expect(args).toContain("--disable-background-networking");
    expect(args).toContain("--disable-component-update");
  });

  it("puts the caller's arguments, in order, after its own", async () => {
    const { profile } = await launchFake(new FakeChild(), ["--one", "--two"]);

    expect(vi.mocked(spawn).mock.lastCall?.[1]).toEqual([
      "--headless=new",
      "--remote-debugging-port=9347",
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "--disable-background-networking",
      "--disable-component-update",
      "--one",
      "--two",
      "about:blank",
    ]);
  });
});

describe("closeChrome", () => {
  it("keeps the profile until Chrome has exited, then deletes it", async () => {
    const child = new FakeChild();
    const chrome = await launchFake(child);

    const closing = closeChrome(chrome);
    await vi.advanceTimersByTimeAsync(4999);
    expect(rm).not.toHaveBeenCalled();
    expect(existsSync(chrome.profile)).toBe(true);
    child.exit(0);
    await closing;

    expect(child.signals).toEqual(["SIGTERM"]);
    expect(existsSync(chrome.profile)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("deletes only its own profile, with a bounded number of retries", async () => {
    const chrome = await launchFake(new FakeChild("SIGTERM"));
    const other = await launchFake(new FakeChild());

    await closeChrome(chrome);

    expect(dirname(chrome.profile)).toBe(tmpdir());
    expect(vi.mocked(rm).mock.calls).toEqual([
      [
        chrome.profile,
        { recursive: true, force: true, maxRetries: 10, retryDelay: 100 },
      ],
    ]);
    expect(existsSync(other.profile)).toBe(true);
  });

  it("kills a Chrome that ignores SIGTERM for 5 seconds", async () => {
    const child = new FakeChild("SIGKILL");
    const chrome = await launchFake(child);

    const closing = closeChrome(chrome);
    await vi.advanceTimersByTimeAsync(4999);
    expect(child.signals).toEqual(["SIGTERM"]);
    await vi.advanceTimersByTimeAsync(1);
    await closing;

    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(existsSync(chrome.profile)).toBe(false);
  });

  it("gives up 5 seconds after SIGKILL, and leaves the profile", async () => {
    const child = new FakeChild();
    const chrome = await launchFake(child);

    const closing = expect(closeChrome(chrome)).rejects.toThrow(
      /process 4242\) did not exit after SIGKILL/,
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await closing;

    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(child.listenerCount("exit")).toBe(0);
    expect(rm).not.toHaveBeenCalled();
    expect(existsSync(chrome.profile)).toBe(true);
  });

  it.each([
    ["with a code", 0, null],
    ["on a signal", null, "SIGTERM"],
  ] as const)(
    "sends no signal to a Chrome that already exited %s, and deletes its profile",
    async (_, code, signal) => {
      const child = new FakeChild();
      const chrome = await launchFake(child);
      child.exit(code, signal);

      await closeChrome(chrome);

      expect(child.signals).toEqual([]);
      expect(existsSync(chrome.profile)).toBe(false);
    },
  );
});
