import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  descendants,
  guard,
  isLoopback,
  listeners,
  parseListeners,
  stillRunning,
} from "./loopback.ts";

describe("descendants", () => {
  const table = [
    "    1     0 /sbin/launchd",
    "  100     1 make studio-local",
    "  200   100 node scripts/run-studio.ts --local",
    "  300   200 uv run --quiet scripts/serve_test_api.py",
    "  301   300 python scripts/serve_test_api.py",
    "  400   200 node next dev -H 127.0.0.1 -p 3000",
    "  401   400 next-server (v16.5.3)",
    "  500     1 an unrelated program",
    "",
  ].join("\n");

  it("finds every process under the root, however deep, and nothing else", () => {
    expect(descendants(200, table).map((process) => process.pid)).toEqual([
      300, 400, 301, 401,
    ]);
  });

  it("keeps each process's command line, to tell it from a reused pid", () => {
    expect(descendants(400, table)).toEqual([
      { pid: 401, command: "next-server (v16.5.3)" },
    ]);
  });

  it("finds nothing under a process without children", () => {
    expect(descendants(500, table)).toEqual([]);
  });
});

describe("stillRunning", () => {
  const started = [
    { pid: 301, command: "python scripts/serve_test_api.py" },
    { pid: 401, command: "next-server (v16.5.3)" },
    { pid: 402, command: "node next dev" },
  ];

  it("keeps a process with the same pid and command line", () => {
    const table = "  301     1 python scripts/serve_test_api.py\n";

    expect(stillRunning(started, table)).toEqual([started[0]]);
  });

  it("ignores a pid another program now uses", () => {
    const table = "  401     1 /usr/bin/some-other-program\n";

    expect(stillRunning(started, table)).toEqual([]);
  });
});

describe("parseListeners", () => {
  it("keeps TCP sockets in LISTEN and unconnected UDP sockets", () => {
    const output = [
      "p401",
      "f20",
      "PTCP",
      "n127.0.0.1:3000",
      "TST=LISTEN",
      "TQR=0",
      "TQS=0",
      "f21",
      "PTCP",
      "n127.0.0.1:52311->127.0.0.1:8000",
      "TST=ESTABLISHED",
      "p301",
      "f5",
      "PUDP",
      "n*:5353",
      "f6",
      "PUDP",
      "n10.0.0.5:6000->10.0.0.1:53",
      "f7",
      "PTCP",
      "n*:8000",
      "TST=LISTEN",
      "",
    ].join("\n");

    expect(parseListeners(output)).toEqual([
      { pid: 401, protocol: "TCP", address: "127.0.0.1:3000" },
      { pid: 301, protocol: "UDP", address: "*:5353" },
      { pid: 301, protocol: "TCP", address: "*:8000" },
    ]);
  });

  it("finds nothing in empty output", () => {
    expect(parseListeners("")).toEqual([]);
  });
});

describe("isLoopback", () => {
  it.each([
    "127.0.0.1:3000",
    "127.1.2.3:80",
    "[::1]:3000",
    "[::ffff:127.0.0.1]:3000",
  ])("accepts %s", (address) => {
    expect(isLoopback(address)).toBe(true);
  });

  it.each([
    "*:3000",
    "0.0.0.0:3000",
    "[::]:3000",
    "192.168.1.205:3000",
    "[fe80::1]:3000",
    "128.0.0.1:3000",
    "127.0.0.1.example:3000",
  ])("refuses %s", (address) => {
    expect(isLoopback(address)).toBe(false);
  });
});

describe("guard", () => {
  const tree = [
    { pid: 301, command: "python scripts/serve_test_api.py" },
    { pid: 401, command: "next-server (v16.5.3)" },
  ];
  const app = { pid: 401, protocol: "TCP", address: "127.0.0.1:3000" };
  const api = { pid: 301, protocol: "TCP", address: "127.0.0.1:8000" };

  it("passes when every expected port is seen, on loopback only", () => {
    expect(guard([app, api], [3000, 8000], tree)).toBeUndefined();
  });

  it("stops when lsof shows no socket at all", () => {
    expect(guard([], [3000, 8000], tree)).toMatch(
      /^stopping: lsof shows no socket at all .*\n.*nothing can be proven/,
    );
  });

  it("stops when lsof doesn't show a port the launcher started", () => {
    expect(guard([app], [3000, 8000], tree)).toMatch(
      /^stopping: lsof doesn't show port 8000, which this launcher started/,
    );
  });

  it("stops when a socket listens beyond loopback, naming its process", () => {
    const wide = { pid: 301, protocol: "TCP", address: "*:8000" };

    expect(guard([app, wide], [3000, 8000], tree)).toBe(
      [
        "stopping: these listen beyond 127.0.0.1, where the local network could reach them:",
        "  pid 301 (python scripts/serve_test_api.py): TCP *:8000",
      ].join("\n"),
    );
  });
});

describe("listeners", () => {
  it("reaches the guard as nothing seen when lsof prints nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taban-lsof-"));
    const stub = join(dir, "lsof");
    writeFileSync(stub, "#!/bin/sh\nexit 1\n");
    chmodSync(stub, 0o755);
    // listeners() looks only under the root, so give this process a child.
    const child = spawn("sleep", ["30"], { stdio: "ignore" });
    try {
      await new Promise((resolve) => child.once("spawn", resolve));

      const found = await listeners(process.pid, stub);

      expect(found).toEqual([]);
      expect(guard(found, [3000], [])).toMatch(/no socket at all/);
    } finally {
      child.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
