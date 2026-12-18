/**
 * The generated client against the real API, started by
 * `scripts/serve_test_api.py` with throwaway sign-in keys on 127.0.0.1.
 *
 * Needs `uv` and the Python environment (`make setup`), as the builder's
 * tests do.
 */
import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApiClient } from "./index";

/** The repository root: this file is `web/packages/api-client/src/api.test.ts`. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

interface Served {
  readonly base_url: string;
  readonly token: string;
  readonly user_id: string;
  readonly email: string;
}

type Server = ChildProcessByStdio<Writable, Readable, Readable>;

let server: Server | undefined;
let served: Served;

function start(): Promise<Served> {
  const child = spawn("uv", ["run", "--quiet", "scripts/serve_test_api.py"], {
    cwd: ROOT,
    stdio: ["pipe", "pipe", "pipe"],
  });
  server = child;
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  return new Promise<Served>((resolve, reject) => {
    createInterface({ input: child.stdout }).once("line", (line) => {
      resolve(JSON.parse(line) as Served);
    });
    child.once("error", (error) => {
      reject(
        new Error(
          `Cannot start the test API (is uv installed?): ${error.message}`,
        ),
      );
    });
    child.once("exit", (code) => {
      reject(
        new Error(
          `The test API stopped (${String(code)}) before it was ready:\n${stderr}`,
        ),
      );
    });
  });
}

/** Closes the server's stdin, which stops it; SIGTERM if it is still up after 10 s. */
async function stop(child: Server): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
  child.stdin.end();
  const timer = setTimeout(() => child.kill("SIGTERM"), 10_000);
  await exited;
  clearTimeout(timer);
}

beforeAll(async () => {
  served = await start();
}, 60_000);

afterAll(async () => {
  if (server !== undefined) await stop(server);
}, 20_000);

describe("GET /v1/me through the generated client", () => {
  it("refuses a request without a token, as a problem", async () => {
    const api = createApiClient({
      baseUrl: served.base_url,
      getAccessToken: () => undefined,
    });

    const { data, error, response } = await api.GET("/v1/me");

    expect(data).toBeUndefined();
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toBe(
      "application/problem+json",
    );
    expect(error?.code).toBe("auth.token_missing");
    expect(error?.status).toBe(401);
    expect(error?.request_id).toBe(response.headers.get("x-request-id"));
  });

  it("returns the signed-in team member for a valid token", async () => {
    const api = createApiClient({
      baseUrl: served.base_url,
      getAccessToken: () => served.token,
    });

    const { data, error, response } = await api.GET("/v1/me");

    expect(error).toBeUndefined();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f]{32}$/);
    expect(data).toEqual({
      user_id: served.user_id,
      email: served.email,
      role: "member",
    });
  });

  it("refuses a tampered token as invalid, not as an outage", async () => {
    const api = createApiClient({
      baseUrl: served.base_url,
      getAccessToken: () => `${served.token}x`,
    });

    const { error, response } = await api.GET("/v1/me");

    expect(response.status).toBe(401);
    expect(error?.code).toBe("auth.token_invalid");
  });
});
