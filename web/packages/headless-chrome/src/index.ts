/**
 * Drives the Chrome already on the machine, headless, over the DevTools
 * protocol. Used by the checks that need a real layout engine, which Vitest's
 * jsdom does not have: the builder's `check-reflow` and the team app's
 * `check-browser`. Nothing is installed.
 *
 * Moved here from the builder's `check-reflow.ts` (task 2.2), unchanged in
 * behaviour, so both checks share one client.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** Where Chrome or Chromium usually lives, on macOS and Linux. */
export const CHROME_CANDIDATES: readonly string[] = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/**
 * The Chrome to drive: `given` if it exists, else the first candidate found.
 *
 * @returns undefined when there is none.
 */
export function findChrome(
  given?: string,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  if (given !== undefined) return exists(given) ? given : undefined;
  return CHROME_CANDIDATES.find((path) => exists(path));
}

/** A message from Chrome: an answer to `send`, or an event. */
export interface Reply {
  readonly id?: number;
  readonly method?: string;
  readonly params?: {
    readonly request?: { readonly url?: string };
    readonly type?: string;
    readonly [name: string]: unknown;
  };
  readonly result?: { readonly result?: { readonly value?: unknown } };
  readonly error?: { readonly message: string };
}

/** A running headless Chrome and the throwaway profile it uses. */
export interface ChromeProcess {
  readonly process: ReturnType<typeof spawn>;
  readonly profile: string;
}

/**
 * Starts headless Chrome with a throwaway profile, listening for DevTools on
 * `port` (on 127.0.0.1 only). Open its tab with `Tab.open(port)`.
 */
export async function launchChrome(
  chrome: string,
  port: number,
  options: {
    readonly profilePrefix?: string;
    readonly args?: readonly string[];
  } = {},
): Promise<ChromeProcess> {
  const profile = await mkdtemp(
    join(tmpdir(), options.profilePrefix ?? "solise-chrome-"),
  );
  return {
    process: spawn(
      chrome,
      [
        "--headless=new",
        `--remote-debugging-port=${String(port)}`,
        `--user-data-dir=${profile}`,
        "--hide-scrollbars",
        ...(options.args ?? []),
        "about:blank",
      ],
      { stdio: "ignore" },
    ),
    profile,
  };
}

/** Stops Chrome and deletes its throwaway profile. */
export async function closeChrome(chrome: ChromeProcess): Promise<void> {
  chrome.process.kill("SIGTERM");
  await sleep(300);
  await rm(chrome.profile, { recursive: true, force: true });
}

/** A minimal DevTools protocol session with one browser tab. */
export class Tab {
  readonly #socket: WebSocket;
  #next = 0;
  readonly #waiting = new Map<number, (reply: Reply) => void>();
  #onLoad: (() => void) | null = null;
  /** Every address the page asked for since the last `takeRequests`. */
  #requests: string[] = [];
  readonly #listeners = new Map<
    string,
    Set<(params: Reply["params"]) => void>
  >();

  /** Use `Tab.open(port)`; this wraps an already open socket. */
  constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      const reply = JSON.parse(String(event.data)) as Reply;
      if (reply.id !== undefined) {
        this.#waiting.get(reply.id)?.(reply);
        this.#waiting.delete(reply.id);
        return;
      }
      if (reply.method === "Page.loadEventFired") {
        this.#onLoad?.();
      } else if (reply.method === "Network.requestWillBeSent") {
        const url = reply.params?.request?.url;
        if (url !== undefined) this.#requests.push(url);
      }
      if (reply.method !== undefined) {
        for (const listener of this.#listeners.get(reply.method) ?? []) {
          listener(reply.params);
        }
      }
    });
  }

  /** Connects to the first page of the Chrome listening on `port`, waiting for it to start. */
  static async open<T extends Tab>(
    this: new (socket: WebSocket) => T,
    port: number,
  ): Promise<T> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await sleep(200);
      try {
        const response = await fetch(`http://127.0.0.1:${String(port)}/json`);
        const targets = (await response.json()) as {
          type: string;
          webSocketDebuggerUrl: string;
        }[];
        const target = targets.find(({ type }) => type === "page");
        if (target !== undefined) {
          const socket = new WebSocket(target.webSocketDebuggerUrl);
          await new Promise((done) => {
            socket.addEventListener("open", done, { once: true });
          });
          const tab = new this(socket);
          await tab.send("Page.enable");
          await tab.send("Network.enable");
          return tab;
        }
      } catch {
        // Chrome is still starting.
      }
    }
    throw new Error("Chrome did not start.");
  }

  /** Sends one DevTools command and waits for its answer. */
  send(method: string, params: object = {}): Promise<Reply> {
    this.#next += 1;
    const id = this.#next;
    this.#socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, fail) => {
      this.#waiting.set(id, (reply) => {
        if (reply.error) fail(new Error(reply.error.message));
        else done(reply);
      });
    });
  }

  /** Calls `listener` for every event `method` (such as `Log.entryAdded`); returns a way to stop. */
  on(method: string, listener: (params: Reply["params"]) => void): () => void {
    const listeners = this.#listeners.get(method) ?? new Set();
    listeners.add(listener);
    this.#listeners.set(method, listeners);
    return () => {
      listeners.delete(listener);
    };
  }

  /** Goes to `url` and waits for its load event. */
  async navigate(url: string): Promise<void> {
    const loaded = new Promise<void>((done) => {
      this.#onLoad = done;
    });
    await this.send("Page.navigate", { url });
    await loaded;
  }

  /** Evaluates `expression` in the page, awaiting a promise, and returns its value. */
  async evaluate(expression: string): Promise<unknown> {
    const reply = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return reply.result?.result?.value;
  }

  /** Every address requested since the last call to `takeRequests`. */
  get requests(): readonly string[] {
    return this.#requests;
  }

  /** Every address requested since the last call, and forgets them. */
  takeRequests(): string[] {
    const requests = this.#requests;
    this.#requests = [];
    return requests;
  }

  /** Closes the DevTools connection. */
  close(): void {
    this.#socket.close();
  }
}
