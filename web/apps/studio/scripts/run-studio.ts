/**
 * Runs the team app with an API, on this computer only: `make studio` and
 * `make studio-local`.
 *
 * - `make studio`: the development database (`scripts/local_postgres.py
 *   serve`, data in `.local/postgres/`), then the API (`uv run taban-studio`,
 *   which reads the root `.env`) and `next dev` (which reads
 *   `web/apps/studio/.env.local`), for work against a real Supabase project.
 * - `make studio-local` (`--local`): `scripts/serve_test_api.py`, which runs
 *   the test API and the fake Supabase Auth, and `next dev` pointed at them,
 *   with fictional accounts. It needs no `.env` value and uses none: the test
 *   API reads no settings file, and the team app is given every setting here.
 *   A setting given beats the file; Next.js still loads `.env.local` if it
 *   exists, and has no switch to stop that.
 *
 * Every process listens on 127.0.0.1 only: `next dev` and the API are told
 * to, whatever the `.env` files say. Once the team app answers, and every
 * five seconds after, every socket of every process started here is checked
 * with `lsof`. One that listens beyond loopback stops everything, and so does
 * a port this launcher started that `lsof` can't see: the check fails closed.
 *
 * The team app's port: `--port` if given; else for `make studio` the one in
 * `STUDIO_ORIGIN`, 3000 if it names none, and for `make studio-local` 3000, or a
 * free one if something, such as another worktree's, already answers there.
 *
 * Ctrl-C stops everything. With `--check` (`make check-studio-local`), it
 * starts as `--local` does, signs in over HTTP, checks that nothing listens
 * beyond loopback and that nothing answers on this computer's network
 * addresses, stops as Ctrl-C would, checks that everything stopped, and exits
 * 1 if any check failed.
 *
 * Usage:
 *   node scripts/run-studio.ts [--local] [--check] [--port 3000]
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import type { NetworkInterfaceInfo } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

import {
  guard,
  isLoopback,
  listeners,
  portOf,
  processTable,
  processTree,
  stillRunning,
} from "./loopback.ts";
import { startDevDatabase } from "./dev-database.ts";
import { DEFAULT_PORT, studioPort } from "./studio-port.ts";
import { APP_DIR, NEXT, ROOT, startTestStack } from "./test-stack.ts";
import type { Stack } from "./test-stack.ts";

const HOST = "127.0.0.1";
const CHECK_EVERY_MS = 5_000;
const READY_WITHIN_MS = 180_000;
const STOP_WITHIN_MS = 10_000;

/** Whether something accepts a connection on `host:port`. */
function answers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const settle = (result: boolean): void => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1_000, () => {
      settle(false);
    });
    socket.once("connect", () => {
      settle(true);
    });
    socket.once("error", () => {
      settle(false);
    });
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, HOST, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function exited(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
}

/** The team app's port when `--port` doesn't give it. */
async function choosePort(
  name: string,
  check: boolean,
  local: boolean,
): Promise<number> {
  if (check) return freePort();
  if (!local) {
    const file = join(APP_DIR, ".env.local");
    return studioPort(
      process.env.STUDIO_ORIGIN,
      existsSync(file) ? readFileSync(file, "utf8") : "",
    );
  }
  if (!(await answers(HOST, DEFAULT_PORT))) return DEFAULT_PORT;
  const port = await freePort();
  console.log(
    `${name}: port ${String(DEFAULT_PORT)} is taken; using ${String(port)}.`,
  );
  return port;
}

/** Resolves true once `url` answers 200, or false if `giveUp` settles first. */
async function pageAnswers(
  url: string,
  giveUp: Promise<unknown>,
): Promise<boolean> {
  const state = { gaveUp: false };
  void giveUp.then(() => (state.gaveUp = true));
  const deadline = Date.now() + READY_WITHIN_MS;
  while (!state.gaveUp && Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(60_000),
      });
      if (response.status === 200) return true;
    } catch {
      // not listening yet, or still compiling
    }
    await sleep(250);
  }
  return false;
}

function welcome(local: Stack | undefined, origin: string): string {
  if (local === undefined) {
    return [
      "",
      "studio: the database, the API and the team app are running, on 127.0.0.1 only.",
      "",
      "  Open the address in STUDIO_ORIGIN (web/apps/studio/.env.local), exactly.",
      `  The team app is on ${origin}.`,
      "  Add yourself to the team with make team-add if you haven't yet.",
      "  Ctrl-C stops all three; the database keeps its data in .local/postgres.",
      "",
    ].join("\n");
  }
  const { member, admin } = local.users;
  const width = Math.max(member.email.length, admin.email.length);
  const lines = [
    "",
    "studio-local: the team app, the test API and a fake Supabase Auth are running,",
    "on 127.0.0.1 only. Nothing here talks to Supabase.",
    "",
    `  Open ${origin} in Chrome.`,
    "",
    "  Sign in with a fictional account. They exist only while this runs:",
    `    member   ${member.email.padEnd(width)}   ${member.password}`,
    `    admin    ${admin.email.padEnd(width)}   ${admin.password}`,
    "",
  ];
  if (existsSync(join(APP_DIR, ".env.local"))) {
    lines.push(
      "  Next.js lists .env.local above: none of its values is used here.",
    );
  }
  lines.push("  Ctrl-C stops everything.", "");
  return lines.join("\n");
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      local: { type: "boolean", default: false },
      check: { type: "boolean", default: false },
      port: { type: "string" },
    },
  });
  const check = values.check;
  const local = values.local || check;
  const name = check ? "check-studio-local" : local ? "studio-local" : "studio";
  const port =
    values.port === undefined
      ? await choosePort(name, check, local)
      : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`${name}: --port must be a port number.`);
    return 2;
  }
  const origin = `http://${HOST}:${String(port)}`;
  if (await answers(HOST, port)) {
    console.error(
      `${name}: something already answers on ${HOST}:${String(port)}. ` +
        "Stop it first: is make studio or make studio-local already running? " +
        "Or give STUDIO_ORIGIN another port in web/apps/studio/.env.local.",
    );
    return 1;
  }

  const children: ChildProcess[] = [];
  process.on("exit", () => {
    for (const child of children) child.kill("SIGTERM");
  });
  let stopping: Promise<number> | undefined;
  const stopped = (): boolean => stopping !== undefined;
  const stop = (code: number, why?: string): Promise<number> => {
    stopping ??= (async () => {
      if (why !== undefined) console.error(`${name}: ${why}`);
      const tree = await processTree(process.pid).catch(() => []);
      for (const child of children) {
        child.stdin?.end();
        child.kill("SIGTERM");
      }
      await Promise.race([
        Promise.all(children.map(exited)),
        sleep(STOP_WITHIN_MS, undefined, { ref: false }),
      ]);
      const left = stillRunning(tree, await processTable());
      for (const leftover of left) {
        try {
          process.kill(leftover.pid, "SIGKILL");
        } catch {
          // it stopped on its own
        }
      }
      return code;
    })();
    return stopping;
  };
  let finished: (code: number) => void = () => undefined;
  const done = new Promise<number>((resolve) => (finished = resolve));
  const finish = (code: number, why?: string): void => {
    void stop(code, why).then(finished);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      finish(0);
    });
  }

  let stack: Stack | undefined;
  let databasePort: number | undefined;
  let api: ChildProcess;
  if (local) {
    const started = await startTestStack(check ? "ignore" : "inherit");
    stack = started.stack;
    api = started.child;
  } else {
    // The database first: the API checks it before it starts serving.
    try {
      const started = await startDevDatabase();
      children.push(started.child);
      databasePort = started.database.database_port;
    } catch (error) {
      return stop(1, error instanceof Error ? error.message : String(error));
    }
    api = spawn("uv", ["run", "--quiet", "taban-studio"], {
      cwd: ROOT,
      // Whatever the root .env says, the API binds to loopback.
      env: { ...process.env, API_HOST: HOST },
      stdio: ["ignore", "inherit", "inherit"],
    });
  }
  children.push(api);

  const env: Record<string, string | undefined> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key !== "NODE_ENV"),
    ),
    NEXT_TELEMETRY_DISABLED: "1",
  };
  if (stack !== undefined) {
    // Every team-app setting, so nothing in .env.local is used.
    Object.assign(env, {
      SUPABASE_URL: stack.supabase_url,
      SUPABASE_PUBLISHABLE_KEY: stack.publishable_key,
      TABAN_API_URL: stack.base_url,
      STUDIO_ORIGIN: origin,
    });
  }
  let nextLog = "";
  const next = spawn(NEXT, ["dev", "-H", HOST, "-p", String(port)], {
    cwd: APP_DIR,
    // A plain record: Next's types make NODE_ENV required on ProcessEnv.
    env: env as NodeJS.ProcessEnv,
    stdio: check
      ? ["ignore", "pipe", "pipe"]
      : ["ignore", "inherit", "inherit"],
  });
  next.stdout?.on("data", (chunk: Buffer) => (nextLog += chunk.toString()));
  next.stderr?.on("data", (chunk: Buffer) => (nextLog += chunk.toString()));
  children.push(next);
  let ending = false;
  const onExit = (why: string) => (): void => {
    // Ctrl-C reaches every process at once: give this one's own handler a
    // moment, so a child stopping for Ctrl-C isn't reported as a failure.
    setTimeout(() => {
      if (!ending && !stopped()) finish(1, why);
    }, 300);
  };
  api.once("exit", onExit("the API stopped; stopping the team app."));
  next.once("exit", onExit("the team app stopped; stopping the API."));

  if (!(await pageAnswers(`${origin}/login`, stopping ?? done))) {
    if (check) console.error(nextLog);
    return stop(1, "the team app didn't start; see above.");
  }
  // The ports this launcher started: `lsof` must show every one of them.
  const expected = [port];
  if (databasePort !== undefined) expected.push(databasePort);
  if (stack !== undefined) {
    expected.push(
      portOf(new URL(stack.base_url).host),
      portOf(new URL(stack.supabase_url).host),
      stack.database_port,
    );
  } else {
    // The API's port is in the root .env: wait until `uv`, or the Python it
    // starts, listens on something, and expect those ports from then on.
    const apiPorts = async (): Promise<number[]> => {
      const pids = new Set([
        api.pid,
        ...(await processTree(api.pid ?? -1)).map((started) => started.pid),
      ]);
      return (await listeners(process.pid))
        .filter((found) => pids.has(found.pid))
        .map((found) => portOf(found.address));
    };
    const deadline = Date.now() + 60_000;
    let seen = await apiPorts();
    while (seen.length === 0) {
      if (stopped() || Date.now() > deadline) {
        return stop(1, "the API didn't start listening; see above.");
      }
      await sleep(250);
      seen = await apiPorts();
    }
    expected.push(...seen);
  }

  if (check && stack !== undefined) {
    return runChecks(stack, origin, port, children, stop, () => {
      ending = true;
    });
  }

  const beyond = async (): Promise<string | undefined> =>
    guard(
      await listeners(process.pid),
      expected,
      await processTree(process.pid),
    );
  const first = await beyond().catch((error: unknown) => String(error));
  if (first !== undefined) return stop(1, first);
  console.log(welcome(stack, origin));
  void (async () => {
    while (!stopped()) {
      // Unreferenced: once everything has stopped, this wait mustn't keep
      // the process alive.
      await sleep(CHECK_EVERY_MS, undefined, { ref: false });
      if (stopped()) break;
      const found = await beyond().catch((error: unknown) => String(error));
      if (found !== undefined && !stopped()) finish(1, found);
    }
  })();
  return done;
}

/** `--check`: what `make check-studio-local` proves. */
async function runChecks(
  stack: Stack,
  origin: string,
  port: number,
  children: readonly ChildProcess[],
  stop: (code: number) => Promise<number>,
  ending: () => void,
): Promise<number> {
  const results: boolean[] = [];
  const report = (ok: boolean, line: string): void => {
    results.push(ok);
    console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
  };
  const expected = [
    port,
    portOf(new URL(stack.base_url).host),
    portOf(new URL(stack.supabase_url).host),
    stack.database_port,
  ];

  try {
    const first = await listeners(process.pid);
    const outside = first.filter((listener) => !isLoopback(listener.address));
    const listening = new Set(
      first.map((listener) => portOf(listener.address)),
    );
    report(
      expected.every((wanted) => listening.has(wanted)),
      "the team app, the test API, the fake Supabase Auth and the database are listening",
    );
    report(
      outside.length === 0,
      `every socket listens on 127.0.0.1 only: ${first.map((listener) => listener.address).join(", ")}`,
    );

    const { admin } = stack.users;
    const signIn = await fetch(`${origin}/auth/sign-in`, {
      method: "POST",
      redirect: "manual",
      headers: {
        origin,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        email: admin.email,
        password: admin.password,
        next: "/",
      }),
    });
    const cookies = signIn.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0] ?? "")
      .join("; ");
    const home = await fetch(`${origin}/`, {
      redirect: "manual",
      headers: { cookie: cookies },
    });
    const page = await home.text();
    report(
      signIn.status === 303 &&
        signIn.headers.get("location") === `${origin}/` &&
        home.status === 200 &&
        page.includes(admin.email) &&
        page.includes("Admin"),
      `signs in as the fictional admin through the fake (${String(signIn.status)}, then ${String(home.status)})`,
    );

    const after = await listeners(process.pid);
    const outsideAfter = after.filter(
      (listener) => !isLoopback(listener.address),
    );
    report(
      outsideAfter.length === 0,
      `still nothing beyond 127.0.0.1 after serving pages (${String(after.length)} sockets)`,
    );

    const addresses = Object.values(networkInterfaces())
      .flat()
      .filter(
        (info): info is NetworkInterfaceInfo =>
          info !== undefined && !info.internal,
      )
      .filter(
        (info) => info.family === "IPv4" || !info.address.startsWith("fe80"),
      )
      .map((info) => info.address);
    const ports = [
      ...new Set(after.map((listener) => portOf(listener.address))),
    ];
    const reached: string[] = [];
    for (const address of addresses) {
      for (const wanted of ports) {
        if (await answers(address, wanted))
          reached.push(`${address}:${String(wanted)}`);
      }
    }
    report(
      reached.length === 0,
      addresses.length === 0
        ? "no network address on this computer to try from (offline)"
        : `nothing answers on any of this computer's ${String(addresses.length)} network addresses` +
            (reached.length ? `: ${String(reached.length)} did` : ""),
    );

    // Ctrl-C: the terminal sends SIGINT to every process started here.
    ending();
    const tree = await processTree(process.pid);
    for (const started of tree) {
      try {
        process.kill(started.pid, "SIGINT");
      } catch {
        // already gone
      }
    }
    await Promise.race([
      Promise.all(children.map(exited)),
      sleep(STOP_WITHIN_MS, undefined, { ref: false }),
    ]);
    await sleep(500);
    const left = stillRunning(tree, await processTable());
    const open: string[] = [];
    for (const wanted of expected) {
      if (await answers(HOST, wanted)) open.push(String(wanted));
    }
    report(
      left.length === 0 && open.length === 0,
      `Ctrl-C stops all ${String(tree.length)} processes and closes every port` +
        (left.length
          ? `; still running: ${left.map((process) => process.command).join(", ")}`
          : "") +
        (open.length ? `; still answering: ${open.join(", ")}` : ""),
    );
  } catch (error) {
    report(
      false,
      `stopped early: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  await stop(0);
  const failed = results.filter((ok) => !ok).length;
  console.log(
    `check-studio-local: ${String(results.length - failed)} of ${String(results.length)} checks passed.`,
  );
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
