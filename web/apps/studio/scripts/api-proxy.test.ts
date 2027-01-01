import { readFileSync, readdirSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startApiProxy } from "./api-proxy.ts";
import type { ApiProxy } from "./api-proxy.ts";

interface Seen {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

let api: Server;
let seen: Seen[];
let proxy: ApiProxy;
let target: string;

beforeEach(async () => {
  seen = [];
  api = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk: Buffer) => (body += chunk.toString()));
    incoming.on("end", () => {
      const { method, url, headers } = incoming;
      seen.push({ method, url, headers, body });
      outgoing.writeHead(201, { "x-from": "the test api" }).end("stored");
    });
  });
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  target = `http://127.0.0.1:${String((api.address() as AddressInfo).port)}`;
  proxy = await startApiProxy(target);
});

afterEach(async () => {
  await proxy.close();
  await new Promise((resolve) => api.close(resolve));
});

describe("the check scripts' API proxy", () => {
  it("listens on 127.0.0.1 only", async () => {
    const outside = Object.values(networkInterfaces())
      .flatMap((addresses) => addresses ?? [])
      .filter((address) => !address.internal && address.family === "IPv4");

    expect(proxy.address.address).toBe("127.0.0.1");
    expect(proxy.url).toBe(`http://127.0.0.1:${String(proxy.address.port)}`);
    for (const { address } of outside) {
      await expect(
        fetch(`http://${address}:${String(proxy.address.port)}/v1/me`),
      ).rejects.toThrow();
    }
  });

  it.each([
    "http://example.com",
    "http://192.168.1.20:8000",
    "http://127.0.0.1.example:8000",
    "https://127.0.0.1:8000",
  ])("refuses to forward to %s", async (elsewhere) => {
    await expect(startApiProxy(elsewhere)).rejects.toThrow(/only to the test/);
  });

  it("passes a request and its answer on as they came, adding no token or cookie", async () => {
    const answer = await fetch(`${proxy.url}/v1/clients?x=1`, {
      method: "POST",
      headers: { "x-sent": "as it was" },
      body: "typed",
    });

    expect(answer.status).toBe(201);
    expect(answer.headers.get("x-from")).toBe("the test api");
    expect(await answer.text()).toBe("stored");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: "POST",
      url: "/v1/clients?x=1",
      body: "typed",
    });
    expect(seen[0]?.headers["x-sent"]).toBe("as it was");
    expect(seen[0]?.headers).not.toHaveProperty("authorization");
    expect(seen[0]?.headers).not.toHaveProperty("cookie");
  });

  it("never follows an address that names another host", async () => {
    const status = await new Promise((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port: proxy.address.port,
          path: "http://example.com/v1/me",
        },
        (answer) => {
          answer.resume();
          resolve(answer.statusCode);
        },
      )
        .on("error", reject)
        .end();
    });

    expect(status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("drops, replaces or holds only the requests a rule is for", async () => {
    const path = /^\/v1\/clients$/;
    const post = () => fetch(`${proxy.url}/v1/clients`, { method: "POST" });

    proxy.use({ method: "POST", path, answer: { kind: "drop" } });
    await expect(post()).rejects.toThrow();
    const other = await fetch(`${proxy.url}/v1/clients`);

    proxy.use({
      method: "POST",
      path,
      answer: { kind: "problem", status: 500, code: "internal" },
    });
    const failed = await post();
    const told = (await failed.json()) as { code: string };

    let release = (): void => undefined;
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    proxy.use({ method: "POST", path, answer: { kind: "hold", until } });
    const held = post();
    await vi.waitFor(() => {
      expect(proxy.matched).toBe(1);
    });
    const reachedWhileHeld = seen.filter(({ method }) => method === "POST");
    release();
    const late = await held;

    proxy.use();
    const after = await post();

    expect(other.status).toBe(201);
    expect([failed.status, told.code]).toEqual([500, "internal"]);
    expect(reachedWhileHeld).toEqual([]);
    expect([late.status, after.status]).toEqual([201, 201]);
  });

  it("drops everything when a rule names no method or path, and counts what it passes on", async () => {
    await fetch(`${proxy.url}/v1/clients`);
    const before = proxy.forwarded;

    proxy.use({ answer: { kind: "drop" } });
    await expect(fetch(`${proxy.url}/v1/clients`)).rejects.toThrow();
    await expect(
      fetch(`${proxy.url}/v1/me`, { method: "POST" }),
    ).rejects.toThrow();

    expect([before, proxy.forwarded, seen.length]).toEqual([1, 0, 1]);
    expect(proxy.matched).toBeGreaterThanOrEqual(2);
  });

  it("logs nothing, whatever it carries", async () => {
    const written = [
      vi.spyOn(process.stdout, "write"),
      vi.spyOn(process.stderr, "write"),
      ...(["log", "info", "warn", "error", "debug"] as const).map((level) =>
        vi.spyOn(console, level),
      ),
    ];

    await fetch(`${proxy.url}/v1/me`, {
      headers: { authorization: "Bearer fictional", cookie: "a=fictional" },
    });
    const calls = written.flatMap((spy) => spy.mock.calls);
    vi.restoreAllMocks();

    expect(seen[0]?.headers.authorization).toBe("Bearer fictional");
    expect(calls).toEqual([]);
  });

  it("is never imported by the app", () => {
    const src = join(import.meta.dirname, "..", "src");
    const importers = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) =>
        /from "[^"]*(scripts\/|api-proxy)/.test(
          readFileSync(join(src, file), "utf8"),
        ),
      );

    expect(importers).toEqual([]);
  });
});
