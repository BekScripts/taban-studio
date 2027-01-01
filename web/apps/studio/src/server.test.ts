/**
 * The built team app, against the real API and a fake Supabase Auth.
 *
 * `beforeAll` starts `scripts/serve_test_api.py` (the API and the fake, on
 * 127.0.0.1), runs `next build`, and starts `next start` on a free port. The
 * tests then talk to it over plain HTTP with a cookie jar: no browser, no
 * Next.js internals, and the real Supabase client libraries throughout.
 *
 * Needs `uv` and the Python environment (`make setup`), as the builder's
 * tests do. The setup allows two minutes: slow machines run `next build`
 * far slower than fast ones.
 */
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import type { ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import axe from "axe-core";
import { JSDOM } from "jsdom";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startApiProxy } from "../scripts/api-proxy.ts";
import type { ApiProxy, Rule } from "../scripts/api-proxy.ts";

import { PREVIEW_SANDBOX, previewPolicy } from "./lib/headers";
import { PUBLIC_PATHS, SESSION_PATHS } from "./lib/routes";
import { OVERSIZED_PART, oversized } from "./lib/site-editor/testing";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(APP_DIR, "../../..");
const NEXT = join(APP_DIR, "node_modules/.bin/next");

interface User {
  readonly id: string;
  readonly email: string;
  readonly password: string;
}

interface Stack {
  readonly base_url: string;
  readonly supabase_url: string;
  readonly publishable_key: string;
  readonly users: Readonly<
    Record<"member" | "admin" | "stranger" | "limited", User>
  >;
}

/** Text that only a signed-in team member's pages contain. */
const PROTECTED = [
  /You(&#x27;|')re signed in/,
  /home-title/,
  /e2e-(member|admin|stranger)@taban\.example/,
  /isn(&#x27;|')t on the Taban Digital team/,
];

let stack: Stack;
/** Between the app and the test API, so a test can take the API down. */
let proxy: ApiProxy;
let origin: string;
let api: ChildProcess | undefined;
let next: ChildProcess | undefined;
const output: string[] = [];
const setCookies: string[] = [];
const locations: string[] = [];

// --- setup ---------------------------------------------------------------------------

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function collect(child: ChildProcess): void {
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => output.push(chunk));
  child.stderr?.on("data", (chunk: string) => output.push(chunk));
}

function run(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: APP_DIR,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `${file} ${args.join(" ")} failed (${String(code)}):\n${log}`,
          ),
        );
    });
  });
}

async function startStack(): Promise<Stack> {
  const child = spawn("uv", ["run", "--quiet", "scripts/serve_test_api.py"], {
    cwd: ROOT,
    stdio: ["pipe", "pipe", "pipe"],
  });
  api = child;
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => output.push(chunk));
  return new Promise<Stack>((resolve, reject) => {
    createInterface({ input: child.stdout }).once("line", (line) => {
      resolve(JSON.parse(line) as Stack);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      reject(
        new Error(`The test API stopped (${String(code)}) before it was ready`),
      );
    });
  });
}

async function waitUntilUp(url: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${url} never answered`);
}

beforeAll(async () => {
  stack = await startStack();
  proxy = await startApiProxy(stack.base_url);
  const port = await freePort();
  origin = `http://127.0.0.1:${String(port)}`;
  // Next sets NODE_ENV itself for build and start.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== "NODE_ENV"),
  );
  // Typed as a plain record: Next's types make NODE_ENV required on ProcessEnv.
  const vars: Record<string, string | undefined> = {
    ...inherited,
    SUPABASE_URL: stack.supabase_url,
    SUPABASE_PUBLISHABLE_KEY: stack.publishable_key,
    TABAN_API_URL: proxy.url,
    STUDIO_ORIGIN: origin,
    NEXT_TELEMETRY_DISABLED: "1",
  };
  const env = vars as NodeJS.ProcessEnv;
  await run(NEXT, ["build"], env);
  next = spawn(NEXT, ["start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: APP_DIR,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  collect(next);
  await waitUntilUp(`${origin}/robots.txt`);
}, 120_000);

afterAll(async () => {
  const stopped = (child: ChildProcess | undefined): Promise<void> =>
    child?.exitCode !== null
      ? Promise.resolve()
      : new Promise((resolve) => {
          child.once("exit", () => {
            resolve();
          });
        });
  next?.kill("SIGTERM");
  api?.stdin?.end();
  await Promise.all([stopped(next), stopped(api)]);
  await proxy.close();
}, 20_000);

beforeEach(async () => {
  proxy.use();
  await fake("outage", { mode: "none" });
  await fake("token-lifetime", { seconds: 3600 });
});

// --- helpers -------------------------------------------------------------------------

/** A browser's cookie jar, for one visitor. */
class Jar {
  readonly #cookies = new Map<string, string>();

  absorb(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      setCookies.push(line);
      const pair = line.split(";")[0] ?? "";
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      if (value === "" || /max-age=0/i.test(line)) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }

  get header(): string {
    return [...this.#cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  get size(): number {
    return this.#cookies.size;
  }

  copy(): Jar {
    const twin = new Jar();
    for (const [name, value] of this.#cookies) twin.#cookies.set(name, value);
    return twin;
  }
}

interface Call {
  readonly method?: string;
  readonly jar?: Jar | undefined;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

async function call(path: string, options: Call = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.jar !== undefined && options.jar.size > 0)
    headers.cookie = options.jar.header;
  const init: RequestInit = {
    method: options.method ?? "GET",
    headers,
    redirect: "manual",
  };
  if (options.body !== undefined) init.body = options.body;
  const response = await fetch(`${origin}${path}`, init);
  options.jar?.absorb(response);
  const location = response.headers.get("location");
  if (location !== null) locations.push(location);
  return response;
}

/** Where a redirect goes, as a path and query inside the app. */
function target(response: Response): string | null {
  const location = response.headers.get("location");
  if (location === null) return null;
  const url = new URL(location, origin);
  return url.origin === origin ? url.pathname + url.search : url.href;
}

function form(fields: Readonly<Record<string, string>>): Call {
  return {
    method: "POST",
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  };
}

async function signIn(
  user: User,
  nextPath = "/",
): Promise<{ readonly response: Response; readonly jar: Jar }> {
  const jar = new Jar();
  const response = await call("/auth/sign-in", {
    ...form({ email: user.email, password: user.password, next: nextPath }),
    jar,
  });
  return { response, jar };
}

async function fake(
  path: string,
  body?: unknown,
): Promise<Record<string, number>> {
  const response = await fetch(`${stack.supabase_url}/__fake__/${path}`, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? null : JSON.stringify(body),
  });
  return (await response.json()) as Record<string, number>;
}

/**
 * A GET sent exactly as written. `fetch` normalises dot segments before
 * sending, which would hide the very paths these tests attack with.
 */
function rawGet(
  path: string,
  jar?: Jar,
): Promise<{
  readonly status: number;
  readonly location: string;
  readonly body: string;
}> {
  const url = new URL(origin);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: url.hostname,
        port: url.port,
        path,
        method: "GET",
        headers:
          jar !== undefined && jar.size > 0 ? { cookie: jar.header } : {},
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location ?? "",
            body,
          });
        });
      },
    );
    req.once("error", reject);
    req.end();
  });
}

/** Paths that normalise to `//evil.example`, another site, if not refused. */
const ESCAPES = [
  "/.//evil.example",
  "/..//evil.example",
  "/x/..//evil.example",
  "/%2e//evil.example",
  "/.%2e//evil.example",
  "/.//@evil.example",
  "/login/..//evil.example",
];

/**
 * Every URL a page renders where a browser would follow or submit it. Next.js
 * also records the page's own address in its hydration data, percent-encoded
 * inside a script; that is the current location, never a link, so it is not
 * checked here.
 */
function renderedUrls(html: string): string[] {
  return [
    ...html.matchAll(
      /\s(?:href|action|src|formaction|content|value)="([^"]*)"/g,
    ),
  ]
    .map((match) => match[1] ?? "")
    .filter(
      (url) =>
        url.startsWith("/") || /^[a-z]+:/i.test(url) || url.includes("evil"),
    );
}

/** Whether a URL the app sent stays on the app. */
function staysOnApp(url: string): boolean {
  if (url === "") return true;
  return new URL(url, origin).origin === origin && !url.startsWith("//");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Signs in with access tokens that expire after a second, and waits for that. */
async function signInExpiring(user: User): Promise<Jar> {
  await fake("token-lifetime", { seconds: 1 });
  const { jar } = await signIn(user);
  await sleep(1_100);
  return jar;
}

function expectNothingProtected(body: string): void {
  for (const marker of PROTECTED) expect(body).not.toMatch(marker);
}

async function routes(): Promise<readonly string[]> {
  const manifest = JSON.parse(
    await readFile(
      join(APP_DIR, ".next/app-path-routes-manifest.json"),
      "utf8",
    ),
  ) as Record<string, string>;
  const internal = new Set(["/_global-error", "/_not-found"]);
  return Object.entries(manifest).flatMap(([source, path]) => {
    if (!/\/(page|route)$/.test(source)) {
      throw new Error(
        `Unrecognised route in the manifest, add a check for it: ${source}`,
      );
    }
    return internal.has(path) ? [] : [path];
  });
}

/**
 * Posts a page's form the way a browser with JavaScript off does: every
 * control's current value, as the page rendered it, with `fill` typed over
 * them, sent as the form's own encoding to the form's own address.
 */
/**
 * A page's main form as a browser with JavaScript off would post it: every
 * control's current value, as the page rendered it, with `fill` typed over
 * them, and the address it posts to.
 */
function formOf(
  html: string,
  path: string,
  fill: Readonly<Record<string, string | File>>,
): { readonly body: FormData; readonly address: URL } {
  const dom = new JSDOM(html);
  // With a part open, the site editor's page has two forms: the part's, in
  // the inspector, and before it the one that saves a version from a file.
  const formElement =
    dom.window.document.querySelector("#inspector form") ??
    dom.window.document.querySelector("main form");
  if (formElement === null) throw new Error(`${path} has no form`);
  const body = new FormData();
  for (const control of formElement.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input[name], select[name], textarea[name]")) {
    if (
      control instanceof dom.window.HTMLInputElement &&
      (control.type === "radio" || control.type === "checkbox") &&
      !control.checked
    ) {
      continue;
    }
    if (Object.hasOwn(fill, control.name)) continue;
    body.append(control.name, control.value);
  }
  for (const [name, value] of Object.entries(fill)) body.set(name, value);
  const action = formElement.getAttribute("action") ?? "";
  return { body, address: new URL(action, `${origin}${path}`) };
}

/** Posts a page's main form the way a browser with JavaScript off does. */
async function submit(
  path: string,
  jar: Jar,
  fill: Readonly<Record<string, string | File>>,
  headers: Readonly<Record<string, string>> = { origin },
  /** The page as loaded earlier, as an older tab still shows it. */
  loaded?: string,
): Promise<Response> {
  const html = loaded ?? (await (await call(path, { jar })).text());
  const { body, address } = formOf(html, path, fill);
  const response = await fetch(address, {
    method: "POST",
    headers: { ...headers, cookie: jar.header },
    body,
    redirect: "manual",
  });
  jar.absorb(response);
  return response;
}

/**
 * Posts a page's main form with a `Host` header of our choosing, as a front
 * door that forwards to another name does. `fetch` can't set `Host`.
 */
async function submitVia(
  host: string,
  path: string,
  jar: Jar,
  fill: Readonly<Record<string, string>>,
  sentOrigin: string,
): Promise<number> {
  const html = await (await call(path, { jar })).text();
  const { body, address } = formOf(html, path, fill);
  const encoded = new Request(address, { method: "POST", body });
  const bytes = Buffer.from(await encoded.arrayBuffer());
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: address.hostname,
        port: address.port,
        path: address.pathname + address.search,
        method: "POST",
        headers: {
          host,
          origin: sentOrigin,
          cookie: jar.header,
          "content-type": encoded.headers.get("content-type") ?? "",
          "content-length": String(bytes.length),
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          resolve(res.statusCode ?? 0);
        });
      },
    );
    req.once("error", reject);
    req.end(bytes);
  });
}

/** Adds a fictional client through the form, and returns its page's path. */
async function addClient(jar: Jar): Promise<string> {
  const added = target(await submit("/clients/new", jar, CLIENT)) ?? "";
  if (!/^\/clients\/[0-9a-f-]{36}$/.test(added)) {
    throw new Error(`adding a client went to ${added}`);
  }
  return added;
}

/** An id no record has. */
const UNKNOWN = "00000000-0000-4000-8000-000000000000";

/** A site file from the repository, as a file chosen from disk. */
async function siteFile(
  path: string,
  change?: (file: Record<string, unknown>) => void,
): Promise<File> {
  const parsed = JSON.parse(await readFile(join(ROOT, path), "utf8")) as Record<
    string,
    unknown
  >;
  change?.(parsed);
  return new File([JSON.stringify(parsed)], "site.json", {
    type: "application/json",
  });
}

/** A fictional fixture site, complete, on three pages. */
const FIXTURE = "fixtures/sites/clovermint-lawn-co/site.json";
/** The full sample, with placeholders. */
const SAMPLE = "contracts/examples/valid/full.json";

/** Adds a client and a site through the forms; returns the site's path. */
async function addSite(jar: Jar): Promise<string> {
  const client = await addClient(jar);
  const added = target(await submit(client, jar, { name: "Main site" })) ?? "";
  if (!/^\/sites\/[0-9a-f-]{36}$/.test(added)) {
    throw new Error(`adding a site went to ${added}`);
  }
  return added;
}

/** Archives a client through the API: no screen does. */
async function archive(client: string): Promise<void> {
  const response = await fetch(`${stack.base_url}/v1${client}/archive`, {
    method: "POST",
    headers: { authorization: `Bearer ${await apiToken(stack.users.member)}` },
  });
  if (!response.ok)
    throw new Error(`archiving a client: ${String(response.status)}`);
}

/** A page of the app, parsed. */
async function documentAt(path: string, jar: Jar): Promise<Document> {
  const response = await call(path, { jar });
  return new JSDOM(await response.text()).window.document;
}

/** The label and address of a client page's next step, if it has one. */
function nextStepOf(document: Document): (string | null)[] | undefined {
  const link = document.querySelector('main a[aria-describedby="next-step"]');
  return link === null
    ? undefined
    : [link.textContent, link.getAttribute("href")];
}

/** An access token for the API, as another device signed in as `user` has. */
async function apiToken(user: User): Promise<string> {
  const response = await fetch(
    `${stack.supabase_url}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: {
        apikey: stack.publishable_key,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: user.email, password: user.password }),
    },
  );
  const body = (await response.json()) as { access_token?: string };
  if (body.access_token === undefined) throw new Error("no access token");
  return body.access_token;
}

/** Saves a site file as a site's next version straight through the API. */
async function saveThroughApi(
  siteId: string,
  /** The site file, or where it is in the repository. */
  file: string | object,
  base: string | null,
): Promise<{ readonly id: string; readonly number: number }> {
  const response = await fetch(
    `${stack.base_url}/v1/sites/${siteId}/versions`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${await apiToken(stack.users.admin)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        base_version_id: base,
        site_file:
          typeof file === "string"
            ? (JSON.parse(await readFile(join(ROOT, file), "utf8")) as unknown)
            : file,
      }),
    },
  );
  if (response.status !== 201)
    throw new Error(`the API saved nothing: ${String(response.status)}`);
  return (await response.json()) as { id: string; number: number };
}

/** The preview frame's address on a site's page, or undefined without one. */
function frameOf(html: string): string | undefined {
  const frame = new JSDOM(html).window.document.querySelector("main iframe");
  return frame?.getAttribute("src") ?? undefined;
}

/** The headers every answer from the preview frame carries. */
function expectFrameHeaders(response: Response): void {
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "content-security-policy": previewPolicy(),
    "referrer-policy": "same-origin",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "cache-control": "no-store",
  });
}

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];

/** A complete intake, as the form's fields. */
const INTAKE = {
  "business.trade": "gutter cleaner",
  "business.serves": "on_site",
  "business.address.none": "on",
  "business.service_areas": "Springfield\nChatham",
  "contact.phone": "555 555 0199",
  "contact.lead_email": "leads@fernbrook.example",
  "contact.booking_url.none": "on",
  "services.0.name": "Gutter cleaning",
  "services.0.price": "from $90",
  "services.1.name": "Repairs",
  "services.1.price.none": "on",
  ...Object.fromEntries(
    WEEKDAYS.flatMap((day) => [
      [`hours.${day}.opens`, "08:00"],
      [`hours.${day}.closes`, "17:00"],
    ]),
  ),
  "hours.sat.closed": "on",
  "hours.sun.closed": "on",
  "presence.website.none": "on",
  "presence.facebook": "https://facebook.example/fernbrook",
  package: "business_site",
};

const CLIENT = {
  name: "Fernbrook Gutters",
  business_kind: "home_services",
  contact_name: "Rowan Fictional",
  email: "rowan@fernbrook.example",
  phone: "(555) 555-0123",
  notes: "Prefers mornings.",
  status: "lead",
};

// --- signed out ------------------------------------------------------------------------

describe("signed out", () => {
  it("knows every route the build serves", async () => {
    const known = new Set([
      ...PUBLIC_PATHS,
      ...SESSION_PATHS,
      "/",
      "/clients",
      "/clients/new",
      "/clients/[clientId]",
      "/clients/[clientId]/intake",
      "/clients/[clientId]/intake/edit",
      "/sites/[siteId]",
      "/sites/[siteId]/current",
    ]);

    expect(new Set(await routes())).toEqual(known);
  });

  it("can't reach the preview frame either: it goes to sign in, under the frame's own policy", async () => {
    const path = `/api/sites/${UNKNOWN}/frame/${UNKNOWN}?page=&width=375`;
    for (const method of ["GET", "HEAD"]) {
      const response = await call(path, { method });

      expect(response.status).toBe(307);
      expect(target(response)).toMatch(/^\/login\?next=/);
      expect(response.headers.get("content-security-policy")).toBe(
        previewPolicy(),
      );
    }
    for (const method of ["POST", "PUT", "DELETE"]) {
      const response = await call(path, { method, headers: { origin } });

      expect([method, response.status]).toEqual([method, 401]);
      expect(response.headers.get("content-security-policy")).toBe(
        previewPolicy(),
      );
    }
  });

  it("can reach nothing outside the public list: every route goes to sign in", async () => {
    const reached: string[] = [];
    for (const path of await routes()) {
      if (PUBLIC_PATHS.has(path)) continue;
      for (const method of ["GET", "HEAD"]) {
        const response = await call(path, { method });
        const body = await response.text();
        expectNothingProtected(body);
        if (
          response.status !== 307 ||
          !(target(response) ?? "").startsWith("/login?next=")
        ) {
          reached.push(`${method} ${path} -> ${String(response.status)}`);
        }
      }
      for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
        const response = await call(path, { method, headers: { origin } });
        expectNothingProtected(await response.text());
        if (response.status !== 401)
          reached.push(`${method} ${path} -> ${String(response.status)}`);
      }
    }

    expect(reached).toEqual([]);
  });

  it.each([
    "/%2e%2e/",
    "/%2E%2E%2F",
    "/login/%2e%2e/",
    "/login/..%2f",
    "/login/",
    "/LOGIN",
    "/Login",
    "//",
    "//login",
    "///",
    "/./",
    "/login/./../",
    "/_next/static/..",
    "/_next/static/../",
    "/_next/static/%2e%2e/",
    "/_next/static/..%2f..%2f",
    "/auth/sign-in/../../",
    "/robots.txt/..",
    "/icon.svg/%2e%2e/",
    "/not-on-team/",
    "/NOT-ON-TEAM",
    "/_next/image?url=%2F&w=64&q=75",
    "/index",
    "/page",
  ])("finds nothing protected at %s", async (path) => {
    for (const method of ["GET", "HEAD"]) {
      const response = await call(path, { method });

      expectNothingProtected(await response.text());
      expect(response.status).not.toBe(200);
      if (response.status === 200) throw new Error(`${path} answered 200`);
    }
  });

  it("ignores headers that try to skip the proxy or reach the app's internals", async () => {
    for (const headers of [
      {
        "x-middleware-subrequest":
          "middleware:middleware:middleware:middleware:middleware",
      },
      {
        "x-middleware-subrequest":
          "src/proxy:src/proxy:src/proxy:src/proxy:src/proxy",
      },
      { rsc: "1" },
      { rsc: "1", "next-router-prefetch": "1" },
      { "next-action": "0123456789abcdef0123456789abcdef01234567" },
      { "x-taban-path": "//evil.example" },
    ]) {
      const response = await call("/", { headers });

      expectNothingProtected(await response.text());
      expect(response.status).toBe(307);
    }
  });

  it("is refused any post from another site, or with no origin at all: 403", async () => {
    for (const path of await routes()) {
      for (const headers of [{ origin: "https://evil.example" }, {}]) {
        const response = await call(path, { method: "POST", headers });

        expect([path, response.status]).toEqual([path, 403]);
        expect(await response.text()).toContain(
          "doesn't match the team app's configured origin",
        );
      }
    }
  });
});

// --- security headers ---------------------------------------------------------------------

describe("security headers", () => {
  const FIXED = {
    "referrer-policy": "same-origin",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex, nofollow",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
  };

  it("are on every kind of response", async () => {
    const member = await signIn(stack.users.member);
    const login = await call("/login");
    const html = await login.text();
    const chunk = /src="(\/_next\/static\/[^"]+\.js)"/.exec(html)?.[1];
    expect(chunk).toBeDefined();
    const responses = {
      page: login,
      "signed-in page": await call("/", { jar: member.jar }),
      redirect: await call("/"),
      "route handler": member.response,
      "not found": await call("/no-such-page", { jar: member.jar }),
      refused: await call("/auth/sign-in", { method: "POST" }),
      robots: await call("/robots.txt"),
      icon: await call("/icon.svg"),
      static: await call(chunk ?? "/"),
    };

    for (const [kind, response] of Object.entries(responses)) {
      const headers = Object.fromEntries(response.headers);
      expect([kind, headers]).toEqual([kind, expect.objectContaining(FIXED)]);
      expect([kind, headers["content-security-policy"]]).toEqual([
        kind,
        expect.stringContaining("frame-ancestors 'none'"),
      ]);
      expect([kind, headers["x-powered-by"]]).toEqual([kind, undefined]);
      if (kind !== "static" && kind !== "icon") {
        expect([kind, headers["cache-control"]]).toEqual([
          kind,
          expect.stringContaining("no-store"),
        ]);
      }
    }
    expect(responses.static.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
  });

  it("carry a fresh nonce every time, on every script in the page, and no unsafe source", async () => {
    const first = await call("/login");
    const second = await call("/login");
    const policy = first.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    const html = await first.text();
    const scripts = html.match(/<script[^>]*>/g) ?? [];

    expect(nonce).toBeDefined();
    expect(second.headers.get("content-security-policy")).not.toBe(policy);
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts)
      expect(script).toContain(`nonce="${nonce ?? ""}"`);
  });
});

// --- signing in -----------------------------------------------------------------------------

describe("signing in", () => {
  it("lets a team member in and shows their email and role", async () => {
    const { response, jar } = await signIn(stack.users.member);
    const home = await call("/", { jar });
    const html = await home.text();

    expect(response.status).toBe(303);
    expect(target(response)).toBe("/");
    expect(home.status).toBe(200);
    expect(html).toContain(stack.users.member.email);
    expect(html).toMatch(/<dd>Member<\/dd>/);
  });

  it("sets the session cookie with every flag, and nothing readable by scripts", async () => {
    const { response } = await signIn(stack.users.member);
    const cookies = response.headers.getSetCookie();

    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/^__Host-taban-session(\.\d+)?=/);
      expect(cookie).toMatch(/; HttpOnly/i);
      expect(cookie).toMatch(/; Secure/i);
      expect(cookie).toMatch(/; SameSite=lax/i);
      expect(cookie).toMatch(/; Path=\//);
      expect(cookie).toMatch(/; Max-Age=604800/);
      expect(cookie).not.toMatch(/; Domain=/i);
    }
  });

  it("gives a wrong password and an unknown email the same answer", async () => {
    const wrong = await signIn({
      ...stack.users.member,
      password: "not-the-password",
    });
    const unknown = await signIn({
      ...stack.users.member,
      email: "nobody@taban.example",
    });

    expect(target(wrong.response)).toBe("/login?error=credentials&next=%2F");
    expect(target(unknown.response)).toBe(target(wrong.response));
    expect(wrong.response.headers.getSetCookie()).toEqual([]);
  });

  it("says so when sign-in is rate-limited", async () => {
    const { response } = await signIn(stack.users.limited);

    expect(target(response)).toBe("/login?error=rate-limited&next=%2F");
  });

  it("says so when Supabase can't be reached", async () => {
    await fake("outage", { mode: "error" });

    const { response } = await signIn(stack.users.member);

    expect(target(response)).toBe("/login?error=unavailable&next=%2F");
  });

  it("gives up on a hanging Supabase at the deadline", async () => {
    await fake("outage", { mode: "hang" });
    const began = Date.now();

    const { response } = await signIn(stack.users.member);
    const took = Date.now() - began;
    await fake("outage", { mode: "none" });

    expect(target(response)).toBe("/login?error=unavailable&next=%2F");
    expect(took).toBeLessThan(8_000);
  }, 20_000);

  it("shows the login page's messages, announced to screen readers", async () => {
    for (const [query, message] of [
      [
        "error=credentials",
        "That email and password don&#x27;t match an account.",
      ],
      ["error=rate-limited", "Too many attempts."],
      ["error=unavailable", "Sign-in isn&#x27;t reachable right now."],
      ["ended=1", "Your session ended. Sign in again."],
    ] as const) {
      const html = await (await call(`/login?${query}`)).text();

      expect(html).toMatch(
        new RegExp(`role="alert"[^>]*>${message.replace(/[.?]/g, "\\$&")}`),
      );
    }
  });

  it("says a sign-out went well as a status, with the focus, and never beside an error", async () => {
    const said = async (query: string) =>
      [
        ...new JSDOM(
          await (await call(`/login?${query}`)).text(),
        ).window.document.querySelectorAll("main [role]"),
      ].map((line) => [
        line.getAttribute("role"),
        line.textContent,
        line.hasAttribute("autofocus"),
      ]);

    expect(await said("signed-out=1")).toEqual([
      ["status", "You've signed out.", true],
    ]);
    expect(await said("ended=1&signed-out=1")).toEqual([
      ["alert", "Your session ended. Sign in again.", true],
    ]);
  });

  it.each([
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
    "valueOf",
  ])(
    "answers an unknown error code (%s) with the generic message",
    async (code) => {
      const response = await call(`/login?error=${code}`);
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toMatch(
        /role="alert"[^>]*>Sign-in didn(&#x27;|')t work\. Try again\./,
      );
    },
  );

  it.each(["constructor", "__proto__", "toString"])(
    "ignores a query parameter named %s",
    async (name) => {
      const response = await call(`/login?${name}=1&next=/clients`);

      expect(response.status).toBe(200);
      expect(await response.text()).toContain('name="next" value="/clients"');
    },
  );

  it("refuses a form over 16 KiB with 413, before parsing it or asking Supabase", async () => {
    const before = (await fake("stats")).password_attempts ?? 0;

    const response = await call(
      "/auth/sign-in",
      form({
        email: stack.users.member.email,
        password: stack.users.member.password,
        padding: "x".repeat(17 * 1024),
      }),
    );

    expect(response.status).toBe(413);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await fake("stats")).password_attempts).toBe(before);
  });

  it("refuses an oversized body sent without a declared length", async () => {
    const chunk = new TextEncoder().encode(
      `email=a%40b.c&password=${"x".repeat(1024)}`,
    );
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 40) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(chunk);
      },
    });

    const response = await fetch(`${origin}/auth/sign-in`, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body,
      duplex: "half",
      redirect: "manual",
    } as RequestInit);

    expect(response.status).toBe(413);
  });

  it.each([
    [
      "an email over 320 characters",
      `${"a".repeat(320)}@taban.example`,
      "secret-1",
    ],
    [
      "a password over 1,024 characters",
      "someone@taban.example",
      "p".repeat(1025),
    ],
  ])(
    "answers %s as wrong credentials without asking Supabase",
    async (_name, email, password) => {
      const before = (await fake("stats")).password_attempts ?? 0;

      const { response } = await signIn({ id: "", email, password });

      expect(target(response)).toBe("/login?error=credentials&next=%2F");
      expect((await fake("stats")).password_attempts).toBe(before);
    },
  );

  it("still asks Supabase for an email and password at their limits", async () => {
    const before = (await fake("stats")).password_attempts ?? 0;

    const { response } = await signIn({
      id: "",
      email: `${"a".repeat(300)}@taban.example`,
      password: "p".repeat(1024),
    });

    expect(target(response)).toBe("/login?error=credentials&next=%2F");
    expect((await fake("stats")).password_attempts).toBe(before + 1);
  });

  it("goes back to the page first asked for, inside the app", async () => {
    const { response } = await signIn(stack.users.member, "/?from=link");

    expect(target(response)).toBe("/?from=link");
  });

  it.each([
    "//evil.example",
    "https://evil.example/",
    "/\\evil.example",
    "\\\\evil.example",
    "/%2F%2Fevil.example",
    "javascript:alert(1)",
    "/login",
  ])("ignores a way back that leaves the app or loops: %s", async (way) => {
    const { response } = await signIn(stack.users.member, way);

    expect(target(response)).toBe("/");
  });

  it.each(ESCAPES)(
    "never sends anyone off the app after signing in: next=%s",
    async (way) => {
      const { response } = await signIn(stack.users.member, way);

      expect(target(response)).toBe("/");
      expect(staysOnApp(response.headers.get("location") ?? "")).toBe(true);
    },
  );

  it.each(ESCAPES)(
    "never sends anyone off the app after a refresh: next=%s",
    async (way) => {
      const { jar } = await signIn(stack.users.member);

      const response = await call(
        `/auth/refresh?next=${encodeURIComponent(way)}`,
        { jar },
      );

      expect(response.status).toBe(303);
      expect(target(response)).toBe("/");
    },
  );

  it.each(ESCAPES)(
    "never puts an outside address in the login form: next=%s",
    async (way) => {
      const html = await (
        await call(`/login?next=${encodeURIComponent(way)}`)
      ).text();

      expect(html).toContain('name="next" value="/"');
      for (const url of renderedUrls(html)) {
        expect([url, staysOnApp(url)]).toEqual([url, true]);
      }
      expect(renderedUrls(html).join(" ")).not.toContain("evil.example");
    },
  );

  it("never renders a way back from the URL except through safeNext", async () => {
    const html = await (
      await call(`/login?next=${encodeURIComponent('"><script>x</script>')}`)
    ).text();

    expect(html).toContain('name="next" value="/"');
    expect(html).not.toContain("<script>x");
  });

  it("sends a signed-in user who isn't on the team to the not-on-team page, from every route", async () => {
    const { jar } = await signIn(stack.users.stranger);
    const landed: string[] = [];
    const protectedPaths = (await routes()).filter(
      (path) => !PUBLIC_PATHS.has(path) && !SESSION_PATHS.has(path),
    );
    for (const path of protectedPaths) {
      const response = await call(path, { jar });
      expectNothingProtected(await response.text());
      landed.push(
        `${path} -> ${String(response.status)} ${target(response) ?? ""}`,
      );
    }
    const page = await call("/not-on-team", { jar });

    expect(protectedPaths).toContain("/");
    expect(landed).toEqual(
      protectedPaths.map((path) => `${path} -> 307 /not-on-team`),
    );
    expect(await page.text()).toMatch(
      /isn(&#x27;|')t on the Taban Digital team/,
    );
  });
});

// --- the session --------------------------------------------------------------------------

describe("the session", () => {
  it("is refreshed by every request inside the refresh margin, and keeps working", async () => {
    await fake("token-lifetime", { seconds: 60 });
    const { jar } = await signIn(stack.users.member);
    const before = (await fake("stats")).refresh_grants ?? 0;

    const statuses = [];
    for (let i = 0; i < 3; i++)
      statuses.push((await call("/", { jar })).status);
    const after = (await fake("stats")).refresh_grants ?? 0;

    expect(statuses).toEqual([200, 200, 200]);
    expect(after - before).toBeGreaterThanOrEqual(3);
  });

  it("survives ten parallel requests refreshing with the same token", async () => {
    await fake("token-lifetime", { seconds: 60 });
    const { jar } = await signIn(stack.users.member);
    const revocationsBefore = (await fake("stats")).reuse_revocations ?? 0;

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => call("/", { jar: jar.copy() })),
    );
    for (const response of responses) jar.absorb(response);
    const afterwards = await call("/", { jar });

    expect(responses.map((response) => response.status)).toEqual(
      Array(10).fill(200),
    );
    expect(afterwards.status).toBe(200);
    expect((await fake("stats")).reuse_revocations).toBe(revocationsBefore);
  });

  it("ends when an old refresh token is reused later, as Supabase does", async () => {
    const jar = await signInExpiring(stack.users.member);
    const original = jar.copy();
    expect((await call("/", { jar })).status).toBe(200);
    await sleep(1_100);
    expect((await call("/", { jar })).status).toBe(200);
    await fake("advance", { seconds: 11 });
    await sleep(1_100);

    const reused = await call("/", { jar: original });
    const latest = await call("/", { jar });

    expect(target(reused)).toBe("/login?ended=1&next=%2F");
    expect(target(latest)).toBe("/login?ended=1&next=%2F");
    expect(original.size).toBe(0);
    expect(jar.size).toBe(0);
  }, 20_000);

  it("ends, clearing the cookies, when the refresh token is revoked", async () => {
    const jar = await signInExpiring(stack.users.member);
    await fake("revoke", { email: stack.users.member.email });

    const response = await call("/", { jar });

    expect(target(response)).toBe("/login?ended=1&next=%2F");
    expect(response.headers.getSetCookie().length).toBeGreaterThan(0);
    expect(
      response.headers.getSetCookie().every((c) => /max-age=0/i.test(c)),
    ).toBe(true);
    expect(jar.size).toBe(0);
  }, 20_000);

  it.each(["error", "hang"] as const)(
    "survives a Supabase %s with an expired token: 503 within the deadline, cookies untouched, then works again",
    async (mode) => {
      const jar = await signInExpiring(stack.users.member);
      const kept = jar.header;
      await fake("outage", { mode, keys: true });
      const began = Date.now();

      const down = await call("/", { jar });
      const took = Date.now() - began;
      const html = await down.text();
      const afterOutage = jar.header;
      await fake("outage", { mode: "none" });
      const recovered = await call("/", { jar });

      expect(down.status).toBe(503);
      expect(html).toContain("We can't check your sign-in right now");
      expect(html).toContain('<a href="/login">sign in again</a>');
      expect(down.headers.getSetCookie()).toEqual([]);
      expect(afterOutage).toBe(kept);
      expect(took).toBeLessThan(8_000);
      expect(recovered.status).toBe(200);
    },
    30_000,
  );

  it("dresses the outage page in the app's colours, and answers it as before", async () => {
    const jar = await signInExpiring(stack.users.member);
    await fake("outage", { mode: "error", keys: true });
    const down = await call("/", { jar });
    const html = await down.text();
    await fake("outage", { mode: "none" });

    const policy = down.headers.get("content-security-policy") ?? "";
    const [, nonce, style] =
      /<style nonce="([^"]+)">([^<]*)<\/style>/.exec(html) ?? [];
    expect(policy).toContain(`'nonce-${nonce ?? "none"}'`);
    expect(down.status).toBe(503);
    expect(down.headers.get("retry-after")).toBe("5");
    expect(down.headers.get("cache-control")).toBe("no-store");
    expect(down.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect([...html.matchAll(/nonce="/g)]).toHaveLength(1);
    // --ink, --canvas, --accent, --danger and --danger-subtle.
    expect([...new Set(style?.match(/#[0-9a-f]{6}/g))].sort()).toEqual([
      "#0f5e5b",
      "#1b1f1e",
      "#b3261e",
      "#f7f5f0",
      "#fbeae7",
    ]);
  }, 20_000);

  it("never links off the app from the outage page, whatever the path", async () => {
    const jar = await signInExpiring(stack.users.member);
    await fake("outage", { mode: "error", keys: true });

    // As a raw path, Next.js normalises each one itself with a same-origin 308
    // before the proxy runs; as a query value, it reaches the 503 page.
    const answers = [];
    for (const way of ESCAPES) {
      answers.push(await rawGet(way, jar));
      answers.push(await rawGet(`/?next=${way}`, jar));
    }
    await fake("outage", { mode: "none" });

    expect(answers.filter((answer) => answer.status === 503)).toHaveLength(
      ESCAPES.length,
    );
    for (const answer of answers) {
      expect(staysOnApp(answer.location)).toBe(true);
      for (const url of renderedUrls(answer.body)) {
        expect([url, staysOnApp(url)]).toEqual([url, true]);
      }
    }
  }, 120_000);

  it("keeps a still-valid session through a Supabase outage, signing nobody out", async () => {
    await fake("token-lifetime", { seconds: 60 });
    const { jar } = await signIn(stack.users.member);
    const kept = jar.header;
    await fake("outage", { mode: "error", keys: true });
    const began = Date.now();

    const during = await call("/", { jar });
    const took = Date.now() - began;
    await fake("outage", { mode: "none" });

    expect(during.status).toBe(200);
    expect(await during.text()).toContain(stack.users.member.email);
    expect(during.headers.getSetCookie()).toEqual([]);
    expect(jar.header).toBe(kept);
    expect(took).toBeLessThan(8_000);
  }, 30_000);

  it("ends on sign-out: cookies deleted, cache cleared, the session revoked at Supabase", async () => {
    const { jar } = await signIn(stack.users.member);
    const stolen = jar.copy();
    const logoutsBefore = (await fake("stats")).logouts ?? 0;

    const out = await call("/auth/sign-out", {
      method: "POST",
      headers: { origin },
      jar,
    });
    const after = await call("/", { jar });
    await fake("token-lifetime", { seconds: 60 });

    expect(target(out)).toBe("/login?signed-out=1");
    expect(out.headers.get("clear-site-data")).toBe('"cache"');
    expect(out.headers.getSetCookie().length).toBeGreaterThan(0);
    expect(out.headers.getSetCookie().every((c) => /max-age=0/i.test(c))).toBe(
      true,
    );
    expect(target(after)).toBe("/login?next=%2F");
    expect((await fake("stats")).logouts).toBe(logoutsBefore + 1);
    expect(stolen.size).toBeGreaterThan(0);
  });

  it("never mixes two people's pages up", async () => {
    const member = await signIn(stack.users.member);
    const admin = await signIn(stack.users.admin);
    const seen: string[] = [];

    for (let round = 0; round < 3; round++) {
      for (const [who, jar] of [
        ["member", member.jar],
        ["admin", admin.jar],
      ] as const) {
        const html = await (await call("/", { jar })).text();
        const other = who === "member" ? stack.users.admin : stack.users.member;
        expect(html).toContain(stack.users[who].email);
        expect(html).not.toContain(other.email);
        seen.push(who);
      }
    }

    expect(seen).toHaveLength(6);
  });
});

// --- the shell ------------------------------------------------------------------------

describe("the shell", () => {
  async function pageAt(path: string, jar: Jar) {
    const response = await call(path, { jar });
    const { document } = new JSDOM(await response.text()).window;
    return { status: response.status, document };
  }

  it("gives every page one bar, one main and one main navigation, past which a first link skips", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);

    for (const path of ["/", "/clients", "/clients/new", client]) {
      const { document } = await pageAt(path, jar);
      const first = document.querySelector(
        "a[href], button, input, select, textarea, summary, [tabindex]",
      );
      const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);

      expect([path, document.querySelectorAll("header").length]).toEqual([
        path,
        1,
      ]);
      expect([path, document.querySelectorAll("main").length]).toEqual([
        path,
        1,
      ]);
      expect(
        [...document.querySelectorAll('nav[aria-label="Main"] a')].map((a) =>
          a.getAttribute("href"),
        ),
      ).toEqual(["/clients"]);
      expect(first?.textContent).toBe("Skip to content");
      expect(first?.getAttribute("href")).toBe("#main");
      expect(document.getElementById("main")?.tagName).toBe("MAIN");
      expect(ids.length).toBe(new Set(ids).size);
    }
  });

  it("marks Clients as the current page, or as the section a page is in", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const site = await addSite(jar);
    const marked: [string, string | null | undefined][] = [];

    for (const path of ["/", "/clients", "/clients/new", client, site]) {
      const { document } = await pageAt(path, jar);
      const link = document.querySelector('nav[aria-label="Main"] a');
      marked.push([path, link?.getAttribute("aria-current")]);
    }

    expect(marked).toEqual([
      ["/", null],
      ["/clients", "page"],
      ["/clients/new", "true"],
      [client, "true"],
      [site, "true"],
    ]);
  });

  it("offers sign-out as a plain form, in the bar and folded away for a phone", async () => {
    const { jar } = await signIn(stack.users.member);
    const { document } = await pageAt("/", jar);
    const forms = [
      ...document.querySelectorAll('header form[action="/auth/sign-out"]'),
    ];

    expect(forms.map((form) => form.getAttribute("method"))).toEqual([
      "post",
      "post",
    ]);
    expect(forms.map((form) => form.closest("details") !== null)).toEqual([
      false,
      true,
    ]);
    expect(forms.map((form) => form.textContent)).toEqual([
      "Sign out",
      "Sign out",
    ]);
  });

  // An unknown client or site is drawn by the browser, so check-browser.ts
  // checks that page: the server's answer to it holds no page to look at.
  it("says a path that matches no route isn't found, on a page with a main of its own", async () => {
    const { jar } = await signIn(stack.users.member);
    const { status, document } = await pageAt("/nowhere", jar);

    expect(status).toBe(404);
    expect(document.querySelector("main h1")?.textContent).toBe(
      "Page not found",
    );
    expect(document.querySelectorAll("main").length).toBe(1);
    expect(document.querySelectorAll("header").length).toBe(0);
    expect(await axeOn(document.documentElement.outerHTML)).toEqual([]);
  });

  it("gives axe nothing to find on the not-on-team page", async () => {
    const { jar } = await signIn(stack.users.stranger);
    const { document } = await pageAt("/not-on-team", jar);

    expect(document.querySelectorAll("main").length).toBe(1);
    expect(await axeOn(document.documentElement.outerHTML)).toEqual([]);
  });

  async function axeOn(html: string): Promise<string[]> {
    const dom = new JSDOM(html, { runScripts: "outside-only" });
    dom.window.eval(axe.source);
    const runner = (dom.window as unknown as { axe: typeof axe }).axe;
    const result = await runner.run(dom.window.document, {
      // jsdom has no layout, so contrast is checked in the real-browser run.
      rules: { "color-contrast": { enabled: false } },
    });
    return result.violations.map((v) => `${v.id}: ${v.help}`);
  }
});

// --- clients --------------------------------------------------------------------------

describe("clients", () => {
  it("are added with JavaScript off, and the page shows the saved phone number", async () => {
    const { jar } = await signIn(stack.users.member);

    const added = await submit("/clients/new", jar, CLIENT);
    const where = target(added) ?? "";
    const page = await call(where, { jar });
    const html = await page.text();
    const list = await (await call("/clients", { jar })).text();

    expect(added.status).toBe(303);
    expect(where).toMatch(/^\/clients\/[0-9a-f-]{36}$/);
    expect(page.status).toBe(200);
    expect(html).toContain("Fernbrook Gutters");
    expect(html).toContain("+15555550123");
    expect(html).toContain("Not started");
    expect(list).toContain(`href="${where}"`);
  });

  it("come back as typed, with the errors tied to their fields, when refused", async () => {
    const { jar } = await signIn(stack.users.member);

    const refused = await submit("/clients/new", jar, {
      ...CLIENT,
      email: "rowan at fernbrook",
      phone: "555-0123",
    });
    const html = await refused.text();
    const dom = new JSDOM(html);
    const field = (id: string) =>
      dom.window.document.getElementById(id) as HTMLInputElement | null;

    expect(refused.status).toBe(200);
    expect(html).toMatch(/role="alert"/);
    expect(field("name")?.value).toBe("Fernbrook Gutters");
    expect(field("email")?.value).toBe("rowan at fernbrook");
    expect(field("email")?.getAttribute("aria-invalid")).toBe("true");
    expect(field("email")?.getAttribute("aria-describedby")).toBe(
      "email-error",
    );
    expect(field("phone")?.getAttribute("aria-describedby")).toBe(
      "phone-hint phone-error",
    );
    expect(dom.window.document.getElementById("email-error")).not.toBeNull();
  });

  it("are added only from the app's own origin", async () => {
    const { jar } = await signIn(stack.users.member);

    const foreign = await submit("/clients/new", jar, CLIENT, {
      origin: "https://evil.example",
    });
    const spoofed = await submit("/clients/new", jar, CLIENT, {
      origin,
      "x-forwarded-host": "evil.example",
    });

    expect(foreign.status).toBe(403);
    expect(spoofed.status).toBe(303);
  });

  it("are added through a front door that forwards under another host name, and only from the app's own origin", async () => {
    const { jar } = await signIn(stack.users.member);
    // What the home server's front door sends on: the browser's origin, and
    // the container's own name as the host.
    const inside = "studio.taban.internal:3000";

    const forwarded = await submitVia(
      inside,
      "/clients/new",
      jar,
      CLIENT,
      origin,
    );
    const forged = await submitVia(
      inside,
      "/clients/new",
      jar,
      CLIENT,
      `http://${inside}`,
    );

    expect(forwarded).toBe(303);
    expect(forged).toBe(403);
  });

  it("answer not found for an unknown or malformed id", async () => {
    const { jar } = await signIn(stack.users.member);

    for (const id of [
      "00000000-0000-4000-8000-000000000000",
      "x",
      "[clientId]",
    ]) {
      const response = await call(`/clients/${id}`, { jar });

      expect([id, response.status]).toEqual([id, 404]);
    }
  });
});

describe("the clients list", () => {
  it("is a table with a caption, headed columns and each client's name heading its row", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const document = await documentAt("/clients", jar);
    const table = document.querySelector("main table");
    const row = table?.querySelector(`a[href="${client}"]`)?.closest("tr");
    const head = [...(table?.querySelectorAll("thead th") ?? [])];

    expect(table?.querySelector("caption")?.textContent).toBe(
      "Clients, newest first",
    );
    expect(
      head.map((cell) => [cell.textContent, cell.getAttribute("scope")]),
    ).toEqual([
      ["Client", "col"],
      ["Kind", "col"],
      ["Status", "col"],
      ["Intake", "col"],
      ["Actions", "col"],
    ]);
    expect(row?.querySelector("th")?.getAttribute("scope")).toBe("row");
    expect(row?.querySelector("th a")?.textContent).toBe("Fernbrook Gutters");
    expect([...(row?.querySelectorAll("td") ?? [])].slice(0, 3)).toMatchObject([
      { textContent: "Home services" },
      { textContent: "Lead" },
      { textContent: "No intake yet" },
    ]);
  });

  it("holds the same clients, facts and links as a table and as a plain list, with no id in either", async () => {
    const { jar } = await signIn(stack.users.member);
    const started = await addClient(jar);
    await submit(`${started}/intake/edit`, jar, {});
    const blank = await addClient(jar);
    const document = await documentAt("/clients", jar);
    const links = (item: Element) =>
      [...item.querySelectorAll("a")].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ]);
    const rows = [...document.querySelectorAll("main tbody tr")].map((row) => ({
      facts: [...row.querySelectorAll("td")]
        .slice(0, 3)
        .map((cell) => cell.textContent)
        .join(" · "),
      links: links(row),
    }));
    const items = [...document.querySelectorAll("main section > ul > li")].map(
      (item) => ({
        facts: item.querySelector("p")?.textContent,
        links: links(item),
      }),
    );

    expect(rows.slice(0, 2)).toEqual([
      {
        facts: "Home services · Lead · No intake yet",
        links: [
          ["Fernbrook Gutters", blank],
          ["Intake for Fernbrook Gutters→", `${blank}/intake`],
        ],
      },
      {
        facts: "Home services · Lead · Intake started",
        links: [
          ["Fernbrook Gutters", started],
          ["Intake for Fernbrook Gutters→", `${started}/intake`],
        ],
      },
    ]);
    expect(items).toEqual(rows);
    expect(
      document.querySelectorAll("main table [id], main section > ul [id]")
        .length,
    ).toBe(0);
  });
});

describe("a client's next step", () => {
  it("is to fill in the intake when none is saved, even with a site", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const without = nextStepOf(await documentAt(client, jar));
    await submit(client, jar, { name: "Main site" });
    const withSite = nextStepOf(await documentAt(client, jar));

    const expected = ["Fill in the intake", `${client}/intake/edit`];
    expect(without).toEqual(expected);
    expect(withSite).toEqual(expected);
  });

  it("is to continue the intake while it's a draft, even with a site", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    await submit(`${client}/intake/edit`, jar, {});
    const without = nextStepOf(await documentAt(client, jar));
    await submit(client, jar, { name: "Main site" });
    const withSite = nextStepOf(await documentAt(client, jar));

    const expected = ["Continue the intake", `${client}/intake/edit`];
    expect(without).toEqual(expected);
    expect(withSite).toEqual(expected);
  });

  it("is to add a site when the intake is complete, by a link to the form's field", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    await submit(`${client}/intake/edit`, jar, INTAKE);
    const document = await documentAt(client, jar);

    expect(nextStepOf(document)).toEqual(["Add a site", "#site-name"]);
    expect(document.getElementById("site-name")?.getAttribute("name")).toBe(
      "name",
    );
  });

  it("is to open the first site listed when the intake is complete, with one site or two", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    await submit(`${client}/intake/edit`, jar, INTAKE);
    const first = target(await submit(client, jar, { name: "Main site" }));
    const withOne = nextStepOf(await documentAt(client, jar));
    const second = target(await submit(client, jar, { name: "Booking page" }));
    const document = await documentAt(client, jar);
    const listed = [...document.querySelectorAll("main li a")]
      .map((link) => link.getAttribute("href"))
      .filter((href) => href?.startsWith("/sites/"));

    expect(withOne).toEqual(["Open Main site", first]);
    expect(nextStepOf(document)).toEqual(["Open Main site", first]);
    expect(listed).toEqual([first, second]);
  });

  it("is none for an archived client, which offers no form and no change", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    await submit(`${client}/intake/edit`, jar, INTAKE);
    await submit(client, jar, { name: "Main site" });
    const open = await (await call(client, { jar })).text();
    await archive(client);
    const document = await documentAt(client, jar);
    const hrefs = [...document.querySelectorAll("main a")].map((link) =>
      link.getAttribute("href"),
    );
    const late = await submit(
      client,
      jar,
      { name: "Late site" },
      { origin },
      open,
    );
    const edit = await documentAt(`${client}/intake/edit`, jar);

    expect(nextStepOf(document)).toBeUndefined();
    expect(document.body.textContent).not.toContain("Next step");
    expect(document.body.textContent).toContain("Home services · Archived");
    expect(document.querySelector("main form")).toBeNull();
    expect(hrefs).toContain(`${client}/intake`);
    expect(hrefs).not.toContain(`${client}/intake/edit`);
    expect(late.headers.get("location")).toBeNull();
    expect((await documentAt(client, jar)).body.textContent).not.toContain(
      "Late site",
    );
    expect(edit.querySelector("main form")).toBeNull();
    expect(edit.body.textContent).toContain(
      "This client is archived, so its intake can't change.",
    );
  });
});

describe("a client's page", () => {
  it("says kind and status under the name, and keeps every other detail, notes included", async () => {
    const { jar } = await signIn(stack.users.member);
    const document = await documentAt(await addClient(jar), jar);
    const details = document.getElementById("details-title")?.parentElement;
    const facts = [...(details?.querySelectorAll("dt") ?? [])].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent,
    ]);

    expect(document.querySelector("h1")?.nextElementSibling?.textContent).toBe(
      "Home services · Lead",
    );
    expect(facts).toEqual([
      ["Contact", "Rowan Fictional"],
      ["Contact's email", "rowan@fernbrook.example"],
      ["Contact's phone", "+15555550123"],
      ["Notes", "Prefers mornings."],
    ]);
  });

  it("and the pages under it lead back by a breadcrumb", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const clients = ["Clients", "/clients"];
    const own = ["Fernbrook Gutters", client];
    const found: [string, (string | null)[][]][] = [];

    for (const path of [
      "/clients/new",
      client,
      `${client}/intake`,
      `${client}/intake/edit`,
    ]) {
      const document = await documentAt(path, jar);
      const crumbs = document.querySelectorAll(
        'main nav[aria-label="Breadcrumb"] a',
      );
      found.push([
        path,
        [...crumbs].map((a) => [a.textContent, a.getAttribute("href")]),
      ]);
    }

    expect(found).toEqual([
      ["/clients/new", [clients]],
      [client, [clients]],
      [`${client}/intake`, [clients, own]],
      [`${client}/intake/edit`, [clients, own]],
    ]);
  });
});

// --- the intake -----------------------------------------------------------------------

describe("the intake", () => {
  it("is filled in and saved with JavaScript off, and its view tells the three states apart", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const first = await (await call(`${client}/intake/edit`, { jar })).text();

    const saved = await submit(`${client}/intake/edit`, jar, INTAKE);
    const again = await saved.text();
    const view = await (await call(`${client}/intake`, { jar })).text();
    const page = await (await call(client, { jar })).text();

    expect(first).toContain('value="Fernbrook Gutters"');
    expect(first).not.toContain("leads@");
    expect(saved.status).toBe(200);
    expect(again).toContain("Saved as version 1. It has everything it needs.");
    expect(again).toContain('value="+15555550199"');
    // The result is in the save bar, which sticks to the screen.
    const line = new JSDOM(again).window.document.querySelector("[autofocus]");
    expect(line?.getAttribute("role")).toBe("status");
    expect(
      line?.parentElement?.querySelector('button[value="save"]'),
    ).not.toBeNull();
    expect(first).toContain("Nothing is saved yet.");
    expect(again).not.toContain("Nothing is saved yet.");
    expect(again).toContain("You&#x27;re changing version 1.");
    expect(first).toContain("<title>Edit intake · Taban Studio</title>");
    expect(view).toContain("<title>Intake · Taban Studio</title>");
    expect(view).toContain("Complete");
    expect(view).toContain("+15555550199");
    expect(view).toContain("No website");
    expect(view).toContain("Not published");
    expect(view).toMatch(/Instagram<\/dt><dd><span[^>]*>Not known yet/);
    expect(page).toContain("Continue the intake");
  });

  it("saves a draft, and lists what is missing", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);

    const saved = await submit(`${client}/intake/edit`, jar, {});
    const view = await (await call(`${client}/intake`, { jar })).text();

    expect(await saved.text()).toMatch(
      /Saved as version 1\. \d+ facts still missing/,
    );
    expect(view).toContain("Draft");
    expect(view).toContain("The public phone number");
    expect(view).toContain(`href="${client}/intake/edit#contact-phone"`);
  });

  it("comes back as typed, with the errors tied to their fields, when refused", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);

    const refused = await submit(`${client}/intake/edit`, jar, {
      ...INTAKE,
      "contact.phone": "555-0199",
      "hours.wed.opens": "",
      "hours.wed.closes": "",
    });
    const html = await refused.text();
    const dom = new JSDOM(html);
    const field = (id: string) =>
      dom.window.document.getElementById(id) as HTMLInputElement | null;

    expect(refused.status).toBe(200);
    expect(html).toContain("Nothing was saved.");
    expect(field("contact-phone")?.value).toBe("555-0199");
    expect(field("contact-phone")?.getAttribute("aria-describedby")).toBe(
      "contact-phone-hint contact-phone-error",
    );
    expect(field("contact-lead_email")?.value).toBe("leads@fernbrook.example");
    expect(
      dom.window.document.getElementById("hours-wed-error"),
    ).not.toBeNull();
    expect(html).toContain('href="#hours-wed"');
  });

  it("refuses a stale save, keeps everything typed, and saves it as the newest version only when asked", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const path = `${client}/intake/edit`;
    const older = await (await call(path, { jar })).text();
    await submit(path, jar, INTAKE);

    const stale = await submit(
      path,
      jar,
      { ...INTAKE, "business.trade": "roof and gutter care" },
      { origin },
      older,
    );
    const html = await stale.text();
    const dom = new JSDOM(html);
    const trade = dom.window.document.getElementById(
      "business-trade",
    ) as HTMLInputElement | null;
    const view = await (await call(`${client}/intake`, { jar })).text();

    expect(stale.status).toBe(200);
    expect(html).toContain("Someone else saved this intake");
    expect(html).toContain("Version 1 was saved");
    expect(trade?.value).toBe("roof and gutter care");
    expect(view).toContain("gutter cleaner");
    expect(view).not.toContain("roof and gutter care");

    const plain = await submit(path, jar, {}, { origin }, html);
    const mine = await submit(
      path,
      jar,
      { intent: "overwrite" },
      { origin },
      html,
    );
    const after = await (await call(`${client}/intake`, { jar })).text();

    expect(plain.status).toBe(200);
    expect(await plain.text()).toContain("Someone else saved this intake");
    expect(mine.status).toBe(200);
    expect(await mine.text()).toContain("Saved as version 2.");
    expect(after).toContain("roof and gutter care");
  });

  it("saves again from the form it hands back, at the new version", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const path = `${client}/intake/edit`;

    const first = await (await submit(path, jar, INTAKE)).text();
    const second = await submit(
      path,
      jar,
      { "business.trade": "gutter specialist" },
      { origin },
      first,
    );

    expect(await second.text()).toContain("Saved as version 2.");
  });

  it("offers more blank rows after saving with Save and add more services", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);

    const saved = await submit(`${client}/intake/edit`, jar, {
      ...INTAKE,
      intent: "more",
    });
    const html = await saved.text();

    expect(html).toContain('name="services.7.name"');
    expect(html).not.toContain('name="services.8.name"');
    expect(html).toContain("Save and add more services");
    expect(html).toContain("Save and add more links");
    expect(html).not.toContain("Save and add more rows");
  });

  it("answers not found for an unknown client, and before anything is saved says so", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const unknown = "/clients/00000000-0000-4000-8000-000000000000";

    expect((await call(`${unknown}/intake`, { jar })).status).toBe(404);
    expect((await call(`${unknown}/intake/edit`, { jar })).status).toBe(404);
    expect(await (await call(`${client}/intake`, { jar })).text()).toContain(
      "Nothing has been saved yet.",
    );
  });
});

// --- accessibility and leaks ----------------------------------------------------------------

// --- sites and the preview ---------------------------------------------------------------

describe("sites", () => {
  it("are added on a client's page with JavaScript off, and open with no version yet", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const html = await (await call(site, { jar })).text();

    expect(html).toContain("Main site");
    expect(html).toContain("No version yet.");
    expect(frameOf(html)).toBeUndefined();
  });

  it("refuse a site with no name, keeping the client's page", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const response = await submit(client, jar, { name: "  " });

    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Give the site a name.");
  });

  it("save a version from a site file, and show it in the sandboxed preview", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const saved = await submit(site, jar, {
      site_file: await siteFile(FIXTURE),
      note: "first cut",
    });
    const html = await saved.text();
    const doc = new JSDOM(html).window.document;
    const frame = doc.querySelector("main iframe");

    expect(html).toContain("Saved as version 1.");
    expect(html).toContain("Version 1, saved");
    expect(frame?.getAttribute("sandbox")).toBe(PREVIEW_SANDBOX);
    expect(frame?.getAttribute("width")).toBe("375");
    expect(frame?.getAttribute("title")).toMatch(
      /^Preview of Home, phone width/,
    );
    // Every page of the site, and the three widths, are plain links.
    const links = [...doc.querySelectorAll("main nav a")].map((a) =>
      a.getAttribute("href"),
    );
    const id = site.slice("/sites/".length);
    for (const slug of ["", "quote"]) {
      expect(links).toContain(`/sites/${id}?page=${slug}&width=375`);
    }
    for (const width of ["768", "1280"]) {
      expect(links).toContain(`/sites/${id}?page=&width=${width}`);
    }
  });

  it("show the page and width the URL names, and the home page for one that's gone", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    await submit(site, jar, { site_file: await siteFile(FIXTURE) });

    const wide = await (
      await call(`${site}?page=quote&width=1280`, { jar })
    ).text();
    const gone = await (
      await call(`${site}?page=gone&width=9`, { jar })
    ).text();

    expect(frameOf(wide)).toMatch(/\?page=quote&width=1280$/);
    expect(wide).toContain(
      "Preview of Quote and hours, desktop width (1280 pixels)",
    );
    expect(frameOf(gone)).toMatch(/\?page=&width=375$/);
    expect(gone).toContain("That page isn&#x27;t in this version");
  });

  it("refuse a stale save: nothing is saved, and the page shows the newer version", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    await submit(site, jar, { site_file: await siteFile(FIXTURE) });
    const older = await (await call(site, { jar })).text();
    await submit(site, jar, { site_file: await siteFile(FIXTURE) });

    const stale = await (
      await submit(
        site,
        jar,
        { site_file: await siteFile(SAMPLE) },
        { origin },
        older,
      )
    ).text();

    expect(stale).toContain("Not saved: a newer version was saved");
    expect(stale).toContain("Version 2, saved");
  });

  it("refuse a file that isn't a site file, saying what is wrong where", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);

    const notJson = await (
      await submit(site, jar, {
        site_file: new File(["not json"], "site.json"),
      })
    ).text();
    const invalid = await (
      await submit(site, jar, {
        site_file: await siteFile(FIXTURE, (file) => {
          file.pages = "none";
        }),
      })
    ).text();

    expect(notJson).toContain(
      "This file isn&#x27;t a site file: it must be JSON.",
    );
    expect(invalid).toContain(
      "The site file has problems, so it wasn&#x27;t saved.",
    );
    expect(invalid).toMatch(/<li>pages[^<]*<\/li>/);
    expect(invalid).toContain("No version yet.");
  });

  it("answer not found for an unknown or malformed site", async () => {
    const { jar } = await signIn(stack.users.member);

    for (const path of [`/sites/${UNKNOWN}`, "/sites/not-an-id"]) {
      const response = await call(path, { jar });
      expect([path, response.status]).toEqual([path, 404]);
    }
  });
});

/** The site file of a site's current version, read straight from the API. */
async function currentFile(siteId: string): Promise<unknown> {
  const response = await fetch(`${stack.base_url}/v1/sites/${siteId}`, {
    headers: { authorization: `Bearer ${await apiToken(stack.users.admin)}` },
  });
  const body = (await response.json()) as {
    current_version: { site_file: unknown } | null;
  };
  return body.current_version?.site_file;
}

/** A site's page with the content editor open on a part. */
function editing(site: string, part: string): string {
  return `${site}?${new URLSearchParams({ part }).toString()}`;
}

/** The parts of a site file the editor offers: the business, each page, the media. */
function partsOf(file: { pages: { slug: string }[] }): string[] {
  return [
    "business",
    ...file.pages.map((page) => `page:${page.slug}`),
    "media",
  ];
}

/** The fixture sites, all six. */
const FIXTURES = [
  "clovermint-lawn-co",
  "copperlark-plumbing",
  "fern-and-fade-studio",
  "ironquill-barbers",
  "lumenpetal-nail-studio",
  "quillfeather-kitchen",
].map((name) => `fixtures/sites/${name}/site.json`);

describe("content editing", () => {
  it("saves every part of every fixture unchanged as the same site file", async () => {
    const { jar } = await signIn(stack.users.member);

    for (const fixture of [...FIXTURES, SAMPLE]) {
      const site = await addSite(jar);
      const id = site.slice("/sites/".length);
      await saveThroughApi(id, fixture, null);
      const before = await currentFile(id);
      const parts = partsOf(
        JSON.parse(await readFile(join(ROOT, fixture), "utf8")) as {
          pages: { slug: string }[];
        },
      );

      for (const [index, part] of parts.entries()) {
        const html = await (await submit(editing(site, part), jar, {})).text();
        expect([fixture, part, html]).toEqual([
          fixture,
          part,
          expect.stringContaining(`Saved as version ${String(index + 2)}.`),
        ]);
        expect([fixture, part, await currentFile(id)]).toEqual([
          fixture,
          part,
          before,
        ]);
      }
    }
  }, 180_000);

  it("saves an edit as a new version, and the preview shows it", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    await saveThroughApi(site.slice("/sites/".length), FIXTURE, null);

    const html = await (
      await submit(editing(site, "page:"), jar, {
        "pages[0].sections[0].heading": "Lawns cut on the day we say",
      })
    ).text();
    const frame = await (await call(frameOf(html) ?? "/", { jar })).text();

    expect(html).toContain("Saved as version 2.");
    expect(html).toContain("Version 2, saved");
    expect(frame).toContain("Lawns cut on the day we say");
  });

  it("comes back as typed, with each error on its field, when refused", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const id = site.slice("/sites/".length);
    await saveThroughApi(id, FIXTURE, null);
    const before = await currentFile(id);

    // Refused by the form: a required field left empty.
    const local = new JSDOM(
      await (
        await submit(editing(site, "business"), jar, {
          "business.tagline": "",
          "business.trade": "lawn people",
        })
      ).text(),
    ).window.document;
    // Refused by the API: an email address that isn't one.
    const remote = new JSDOM(
      await (
        await submit(editing(site, "business"), jar, {
          "business.lead_email": "not an email",
        })
      ).text(),
    ).window.document;

    const tagline = local.querySelector('[name="business.tagline"]');
    expect(local.querySelector("[role=alert]")?.textContent).toContain(
      "Fill this in, or mark it as still to fill in.",
    );
    expect(tagline?.getAttribute("aria-invalid")).toBe("true");
    expect(
      local.querySelector<HTMLInputElement>('[name="business.trade"]')?.value,
    ).toBe("lawn people");
    const email = remote.querySelector<HTMLInputElement>(
      '[name="business.lead_email"]',
    );
    expect(email?.value).toBe("not an email");
    expect(email?.getAttribute("aria-invalid")).toBe("true");
    expect(
      remote.getElementById(`${email?.id ?? ""}-error`)?.textContent,
    ).toMatch(/email/i);
    expect(await currentFile(id)).toEqual(before);
  });

  it("refuses a stale save, keeps everything typed, and saves it as the newest version only when asked", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const id = site.slice("/sites/".length);
    const first = await saveThroughApi(id, FIXTURE, null);
    const older = await (await call(editing(site, "business"), { jar })).text();
    await saveThroughApi(id, FIXTURE, first.id);

    const stale = await submit(
      editing(site, "business"),
      jar,
      { "business.trade": "lawn and hedge care" },
      { origin },
      older,
    );
    const html = await stale.text();
    const trade = new JSDOM(
      html,
    ).window.document.querySelector<HTMLInputElement>(
      '[name="business.trade"]',
    );

    expect(html).toContain("Someone else saved this site");
    expect(html).toContain("Version 2 was saved");
    expect(trade?.value).toBe("lawn and hedge care");
    expect(
      ((await currentFile(id)) as { business: { trade: string } }).business
        .trade,
    ).not.toBe("lawn and hedge care");

    const plain = await submit(
      editing(site, "business"),
      jar,
      {},
      { origin },
      html,
    );
    const mine = await submit(
      editing(site, "business"),
      jar,
      { intent: "overwrite" },
      { origin },
      html,
    );

    expect(await plain.text()).toContain("Someone else saved this site");
    expect(await mine.text()).toContain("Saved as version 3.");
    expect(
      ((await currentFile(id)) as { business: { trade: string } }).business
        .trade,
    ).toBe("lawn and hedge care");
  });

  it("adds and removes a list's items with JavaScript off, saving only on Save", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const id = site.slice("/sites/".length);
    await saveThroughApi(id, FIXTURE, null);
    const faq = "pages[1].sections[2].items";
    const count =
      (
        (await currentFile(id)) as {
          pages: { sections: { items?: unknown[] }[] }[];
        }
      ).pages[1]?.sections[2]?.items?.length ?? 0;
    const at = `${faq}[${String(count)}]`;

    const added = await (
      await submit(editing(site, "page:quote"), jar, { intent: `add:${faq}` })
    ).text();
    expect(added).toContain("Nothing is saved until you press Save.");
    expect(added).toContain(`name="${at}.question"`);
    expect(added).toContain("Version 1, saved");

    const saved = await (
      await submit(
        editing(site, "page:quote"),
        jar,
        {
          [`${at}.question`]: "Do you mow in the rain?",
          [`${at}.answer`]:
            "Not in heavy rain: we move the visit to the next dry day.",
        },
        { origin },
        added,
      )
    ).text();
    const after = (await currentFile(id)) as {
      pages: { sections: { items: { question: string }[] }[] }[];
    };

    expect(saved).toContain("Saved as version 2.");
    expect(after.pages[1]?.sections[2]?.items.at(-1)?.question).toBe(
      "Do you mow in the rain?",
    );

    const removed = await (
      await submit(editing(site, "page:quote"), jar, {
        intent: `remove:${at}`,
      })
    ).text();
    expect(removed).not.toContain(`name="${at}.question"`);
  });

  it("never changes a saved review, and shows it as it is", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const id = site.slice("/sites/".length);
    await saveThroughApi(id, FIXTURE, null);
    const before = (await currentFile(id)) as {
      pages: { sections: { type: string; items?: unknown[] }[] }[];
    };
    const index =
      before.pages[0]?.sections.findIndex(
        (section) => section.type === "reviews",
      ) ?? -1;
    const review = `pages[0].sections[${String(index)}].items[0]`;

    const html = await (
      await submit(editing(site, "page:"), jar, {
        [`${review}.text`]: "Words nobody wrote.",
        [`${review}.reviewer_name`]: "Someone else",
      })
    ).text();

    expect(index).toBeGreaterThan(-1);
    expect(html).toContain("Saved as version 2.");
    expect(html).not.toContain(`name="${review}.text"`);
    expect(await currentFile(id)).toEqual(before);
  });

  it("offers no address for a business that only travels, and shows placeholders as still to fill in", async () => {
    const { jar } = await signIn(stack.users.member);
    const travelling = await addSite(jar);
    await saveThroughApi(travelling.slice("/sites/".length), FIXTURE, null);
    const sample = await addSite(jar);
    await saveThroughApi(sample.slice("/sites/".length), SAMPLE, null);

    const business = await (
      await call(editing(travelling, "business"), { jar })
    ).text();
    const contact = await (
      await call(editing(sample, "page:contact"), { jar })
    ).text();

    expect(business).not.toContain('name="business.address');
    expect(business).toContain(
      "No address: the business goes to its customers",
    );
    expect(contact).toContain("Still to fill in");
    expect(contact).toContain("Owner to confirm years in business");
  });

  it("answers not found for an unknown part, and opens none until asked", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const empty = await (await call(site, { jar })).text();
    await saveThroughApi(site.slice("/sites/".length), FIXTURE, null);

    const unknown = await call(editing(site, "page:gone"), { jar });
    const proto = await call(editing(site, "__proto__"), { jar });
    const none = await (await call(site, { jar })).text();

    expect(empty).not.toContain("Edit content");
    expect(unknown.status).toBe(404);
    expect(proto.status).toBe(404);
    expect(none).toContain("Choose a part to edit");
  });
});

/** Saves a site file object as a site's next version straight through the API. */
async function saveFileThroughApi(
  siteId: string,
  file: unknown,
  base: string | null,
): Promise<{ readonly id: string; readonly number: number }> {
  const response = await fetch(
    `${stack.base_url}/v1/sites/${siteId}/versions`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${await apiToken(stack.users.admin)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ base_version_id: base, site_file: file }),
    },
  );
  if (response.status !== 201)
    throw new Error(`the API saved nothing: ${String(response.status)}`);
  return (await response.json()) as { id: string; number: number };
}

/** The API's answer about a theme choice, asked straight. */
async function contrastThroughApi(theme: Record<string, unknown>): Promise<{
  readonly primary: {
    readonly passes: boolean;
    readonly passing_primary_shade: string | null;
    readonly checks: readonly {
      readonly ratio: number;
      readonly passes: boolean;
    }[];
  } | null;
}> {
  const response = await fetch(`${stack.base_url}/v1/themes/contrast`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await apiToken(stack.users.admin)}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(theme),
  });
  if (response.status !== 200)
    throw new Error(`the API answered ${String(response.status)}`);
  return (await response.json()) as Awaited<
    ReturnType<typeof contrastThroughApi>
  >;
}

/** The note of a site's newest version, read straight from the API. */
async function latestNote(siteId: string): Promise<string | null> {
  const response = await fetch(
    `${stack.base_url}/v1/sites/${siteId}/versions?limit=1`,
    {
      headers: {
        authorization: `Bearer ${await apiToken(stack.users.admin)}`,
      },
    },
  );
  const body = (await response.json()) as {
    items: { note: string | null }[];
  };
  return body.items[0]?.note ?? null;
}

/** A fixture's site file, parsed, to change before saving. */
async function fixtureFile(path: string): Promise<SiteJson> {
  return JSON.parse(await readFile(join(ROOT, path), "utf8")) as SiteJson;
}

interface SectionJson {
  readonly id: string;
  readonly type: string;
  readonly layout: string;
  readonly hidden?: boolean;
  readonly heading?: unknown;
  readonly items?: unknown[];
}

interface SiteJson {
  primary_action: string;
  theme: Record<string, unknown>;
  pages: { slug: string; sections: SectionJson[] }[];
}

/** A site file's theme, without the fields the API stores as null. */
async function themeOf(siteId: string): Promise<Record<string, unknown>> {
  const { theme } = (await currentFile(siteId)) as SiteJson;
  return Object.fromEntries(
    Object.entries(theme).filter(([, value]) => value !== null),
  );
}

/** The structure parts of a site file: the look, the main button, each page's sections. */
function structureOf(file: { pages: { slug: string }[] }): string[] {
  return [
    "look",
    "action",
    ...file.pages.map((page) => `sections:${page.slug}`),
  ];
}

/** A site with a fixture saved, and its id. */
async function siteWith(
  jar: Jar,
  file: string | SiteJson,
): Promise<{
  readonly site: string;
  readonly id: string;
  readonly first: string;
}> {
  const site = await addSite(jar);
  const id = site.slice("/sites/".length);
  const saved =
    typeof file === "string"
      ? await saveThroughApi(id, file, null)
      : await saveFileThroughApi(id, file, null);
  return { site, id, first: saved.id };
}

describe("structure controls", () => {
  it("saves every structure part of every fixture unchanged as the same site file", async () => {
    const { jar } = await signIn(stack.users.member);

    for (const fixture of [...FIXTURES, SAMPLE]) {
      const { site, id } = await siteWith(jar, fixture);
      const before = await currentFile(id);
      const parts = structureOf(await fixtureFile(fixture));

      for (const [index, part] of parts.entries()) {
        const html = await (await submit(editing(site, part), jar, {})).text();
        expect([fixture, part, html]).toEqual([
          fixture,
          part,
          expect.stringContaining(`Saved as version ${String(index + 2)}.`),
        ]);
        expect([fixture, part, await currentFile(id)]).toEqual([
          fixture,
          part,
          before,
        ]);
      }
    }
  }, 180_000);

  it("reorders, lays out, hides, shows, adds and removes sections on every fixture, one version per save", async () => {
    const { jar } = await signIn(stack.users.member);

    for (const fixture of FIXTURES) {
      const { site, id } = await siteWith(jar, fixture);
      const path = editing(site, "sections:");
      const before = (await currentFile(id)) as SiteJson;
      const home = () =>
        currentFile(id).then(
          (file) => (file as SiteJson).pages[0]?.sections ?? [],
        );
      const [first, second] = before.pages[0]?.sections ?? [];

      // Moved with JavaScript off: nothing is saved until Save.
      const moved = await (
        await submit(path, jar, { intent: "down:pages[0].sections[0]" })
      ).text();
      expect([fixture, moved]).toEqual([
        fixture,
        expect.stringContaining("Nothing is saved until you press Save."),
      ]);
      expect(await currentFile(id)).toEqual(before);
      const reordered = await (
        await submit(path, jar, {}, { origin }, moved)
      ).text();
      expect(reordered).toContain("Saved as version 2.");
      expect((await home()).slice(0, 2)).toEqual([second, first]);
      expect(await latestNote(id)).toBe("Reordered sections on /");

      // Another of its type's layouts.
      const layout = new JSDOM(reordered).window.document.querySelector(
        '[name="pages[0].sections[0].layout"]',
      );
      const other = [...(layout?.querySelectorAll("option") ?? [])]
        .map((option) => option.getAttribute("value") ?? "")
        .find((value) => value !== second?.layout);
      await submit(path, jar, {
        "pages[0].sections[0].layout": other ?? "",
      });
      expect((await home())[0]?.layout).toBe(other);
      const laidOut = await currentFile(id);

      // Hidden, kept in the file, gone from the preview; then shown again.
      const hidden = await (
        await submit(path, jar, { "pages[0].sections[1].hidden": "on" })
      ).text();
      const frame = await (await call(frameOf(hidden) ?? "/", { jar })).text();
      expect((await home())[1]).toMatchObject({ id: first?.id, hidden: true });
      expect(frame).not.toContain(`id="${first?.id ?? ""}"`);
      await submit(path, jar, { "pages[0].sections[1].hidden": "" });
      expect(await currentFile(id)).toEqual(laidOut);

      // Added at the end, as placeholders only, then removed after a second press.
      const count = (await home()).length;
      const added = await (
        await submit(path, jar, {
          intent: "add-section",
          new_section: "faq:accordion",
        })
      ).text();
      expect(added).toContain("Added an FAQ section.");
      await submit(path, jar, {}, { origin }, added);
      const faq = (await home()).at(-1);
      expect(faq).toMatchObject({
        type: "faq",
        layout: "accordion",
        heading: {
          placeholder: true,
          note: "Write the heading for this FAQ section.",
        },
      });
      expect(await latestNote(id)).toBe("Added an FAQ section to /");
      const last = `pages[0].sections[${String(count)}]`;
      const asked = await (
        await submit(path, jar, { intent: `remove:${last}` })
      ).text();
      expect(asked).toContain("Yes, remove it");
      expect((await home()).length).toBe(count + 1);
      const confirmed = await (
        await submit(
          path,
          jar,
          { intent: `remove-confirmed:${last}` },
          { origin },
          asked,
        )
      ).text();
      await submit(path, jar, {}, { origin }, confirmed);
      expect(await currentFile(id)).toEqual(laidOut);
      expect(await latestNote(id)).toBe("Removed an FAQ section from /");
    }
  }, 240_000);

  it("switches theme and palette, and refuses a palette not made for the theme until another is picked", async () => {
    const { jar } = await signIn(stack.users.member);
    // Copperlark: bold, its own colours, no overrides.
    const { site, id } = await siteWith(
      jar,
      "fixtures/sites/copperlark-plumbing/site.json",
    );
    const look = editing(site, "look");

    await submit(look, jar, { "theme.id": "clean" });
    expect(await themeOf(id)).toEqual({
      id: "clean",
      motion: "none",
    });
    await submit(look, jar, { "theme.palette": "sage" });
    expect(await themeOf(id)).toEqual({
      id: "clean",
      palette: "sage",
      motion: "none",
    });
    expect(await latestNote(id)).toBe("Changed the look");

    const before = await currentFile(id);
    const refused = await (
      await submit(look, jar, { "theme.id": "bold" })
    ).text();
    expect(refused).toContain("That palette isn't made for this theme");
    expect(await currentFile(id)).toEqual(before);
    const picked = await (
      await submit(
        look,
        jar,
        { intent: "pick-palette", pick_palette: "mint" },
        { origin },
        refused,
      )
    ).text();
    expect(picked).toContain("Nothing is saved until you press Save.");
    expect(await currentFile(id)).toEqual(before);
    await submit(look, jar, {}, { origin }, picked);
    expect(await themeOf(id)).toEqual({
      id: "bold",
      palette: "mint",
      motion: "none",
    });
  });

  it("saves nothing when a theme switch makes the primary colour fail, until the team chooses", async () => {
    const { jar } = await signIn(stack.users.member);
    // Clovermint: clean with moss and a dark green primary, which passes;
    // moss is made for rich too, where it doesn't.
    const answer = await contrastThroughApi({
      id: "rich",
      palette: "moss",
      primary_colour: "#1f6b3a",
    });
    const shade = answer.primary?.passing_primary_shade;
    expect(answer.primary?.passes).toBe(false);
    expect(shade).toMatch(/^#[0-9a-f]{6}$/);

    const outcomes: Record<string, Record<string, unknown>> = {
      "use-shade": {
        id: "rich",
        palette: "moss",
        primary_colour: shade,
        motion: "subtle",
      },
      "use-as-accent": {
        id: "rich",
        palette: "moss",
        accent_colour: "#1f6b3a",
        motion: "subtle",
      },
      "remove-primary": { id: "rich", palette: "moss", motion: "subtle" },
      "keep-old-theme": {
        id: "clean",
        palette: "moss",
        primary_colour: "#1f6b3a",
        motion: "subtle",
      },
    };
    for (const [intent, theme] of Object.entries(outcomes)) {
      const { site, id } = await siteWith(jar, FIXTURE);
      const look = editing(site, "look");
      const before = await currentFile(id);

      const panel = await (
        await submit(look, jar, { "theme.id": "rich" })
      ).text();
      expect(panel).toContain("That primary colour doesn't read well");
      for (const check of answer.primary?.checks ?? []) {
        if (!check.passes) expect(panel).toContain(`${String(check.ratio)}:1`);
      }
      expect(panel).toContain(`Use ${shade ?? ""} instead`);
      expect(panel).toContain("Use #1f6b3a as the accent");
      expect(await currentFile(id)).toEqual(before);

      const chosen = await (
        await submit(look, jar, { intent }, { origin }, panel)
      ).text();
      expect([intent, chosen]).toEqual([
        intent,
        expect.stringContaining("Nothing is saved until you press Save."),
      ]);
      expect(await currentFile(id)).toEqual(before);

      const saved = await (
        await submit(look, jar, {}, { origin }, chosen)
      ).text();
      expect([intent, saved]).toEqual([
        intent,
        expect.stringContaining("Saved as version 2."),
      ]);
      expect([intent, await themeOf(id)]).toEqual([intent, theme]);
    }
  }, 120_000);

  it("offers a main button only with what it needs, and shows Python's refusal on it", async () => {
    const { jar } = await signIn(stack.users.member);
    // Copperlark: call, with a quote form, and no booking link.
    const { site, id } = await siteWith(
      jar,
      "fixtures/sites/copperlark-plumbing/site.json",
    );
    const path = editing(site, "action");
    const before = await currentFile(id);

    const page = await (await call(path, { jar })).text();
    const refused = new JSDOM(
      await (await submit(path, jar, { primary_action: "booking" })).text(),
    ).window.document;
    const saved = await (
      await submit(path, jar, { primary_action: "quote" })
    ).text();

    expect(page).not.toContain('value="booking"');
    expect(page).toContain(
      "Book online: Add the booking link in Business first.",
    );
    expect(
      refused.getElementById("f-primary_action")?.getAttribute("aria-invalid"),
    ).toBe("true");
    expect(
      refused.getElementById("f-primary_action-error")?.textContent,
    ).toContain("booking_url");
    expect(saved).toContain("Saved as version 2.");
    expect(((await currentFile(id)) as SiteJson).primary_action).toBe("quote");
    expect(before).not.toEqual(await currentFile(id));
    expect(await latestNote(id)).toBe("Changed the main button to Get a quote");
  });

  it("adds a reviews section only with a real review typed in", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site, id } = await siteWith(jar, FIXTURE);
    const path = editing(site, "sections:quote");
    const before = await currentFile(id);
    const at = "pages[1].sections[3].items[0]";

    const added = await (
      await submit(path, jar, {
        intent: "add-section",
        new_section: "reviews:grid",
      })
    ).text();
    const empty = await (await submit(path, jar, {}, { origin }, added)).text();
    expect(added).toContain(`name="${at}.reviewer_name"`);
    expect(empty).toContain("Nothing was saved");
    expect(await currentFile(id)).toEqual(before);

    const saved = await (
      await submit(
        path,
        jar,
        {
          [`${at}.reviewer_name`]: "Ada Fictional",
          [`${at}.text`]: "They came the same day.",
          [`${at}.source`]: "google",
        },
        { origin },
        empty,
      )
    ).text();
    const section = ((await currentFile(id)) as SiteJson).pages[1]?.sections[3];

    expect(saved).toContain("Saved as version 2.");
    expect(section).toMatchObject({
      id: "reviews-2",
      type: "reviews",
      layout: "grid",
      items: [
        {
          reviewer_name: "Ada Fictional",
          text: "They came the same day.",
          source: "google",
        },
      ],
    });
  });

  it("never offers a location to a business that only travels, and Python refuses one posted anyway", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site, id } = await siteWith(jar, FIXTURE);
    const path = editing(site, "sections:quote");
    const before = await currentFile(id);

    const page = await (await call(path, { jar })).text();
    const refused = await (
      await submit(path, jar, {
        "pages[1].sections~count": "4",
        "pages[1].sections[3]~from": "new",
        "pages[1].sections[3]~type": "location",
        "pages[1].sections[3].layout": "split",
      })
    ).text();

    expect(page).not.toContain('value="location:');
    expect(page).toContain("The business goes to its customers");
    expect(refused).toContain("Nothing was saved");
    expect(refused).toContain("serves &#x27;on_site&#x27;");
    expect(await currentFile(id)).toEqual(before);
  });

  it("refuses to remove a page's only section, or the quote form the main button needs", async () => {
    const { jar } = await signIn(stack.users.member);
    const minimal = await siteWith(
      jar,
      "contracts/examples/valid/minimal.json",
    );
    const quote = await siteWith(jar, FIXTURE);

    const only = await (
      await submit(editing(minimal.site, "sections:"), jar, {
        intent: "remove-confirmed:pages[0].sections[0]",
      })
    ).text();
    const removed = await (
      await submit(editing(quote.site, "sections:quote"), jar, {
        intent: "remove-confirmed:pages[1].sections[0]",
      })
    ).text();
    const hidden = await (
      await submit(editing(quote.site, "sections:quote"), jar, {
        "pages[1].sections[0].hidden": "on",
      })
    ).text();

    expect(only).toContain("A page needs at least one section.");
    for (const html of [removed, hidden]) {
      expect(html).toContain(
        "The main button asks for a quote. Change the main button first, then remove or hide this form.",
      );
      expect(html).toMatch(
        /href="[^"]*part=action[^"]*">Change the main button</,
      );
    }
    expect(await latestNote(quote.id)).toBeNull();
  });

  it("opens an older version whose main button asks for a quote with no quote form", async () => {
    const { jar } = await signIn(stack.users.member);
    const file = await fixtureFile(
      "fixtures/sites/copperlark-plumbing/site.json",
    );
    file.primary_action = "quote";
    const contact = file.pages[2];
    if (contact !== undefined) {
      contact.sections = contact.sections.filter(
        (section) => section.type !== "quote_form",
      );
    }
    const { site } = await siteWith(jar, file);

    const action = await call(editing(site, "action"), { jar });
    const sections = await call(editing(site, "sections:contact"), { jar });
    const html = await action.text();

    expect(action.status).toBe(200);
    expect(sections.status).toBe(200);
    expect(html).not.toContain('value="quote"');
    expect(html).toContain(
      "Get a quote: Add a quote form section to a page, or show a hidden one, first.",
    );
  });

  it.each([
    [
      "look",
      { "theme.motion": "lively" },
      '[name="theme.motion"][value="lively"][checked]',
    ],
    [
      "action",
      { primary_action: "call" },
      '[name="primary_action"][value="call"][checked]',
    ],
    [
      "sections:quote",
      { intent: "down:pages[1].sections[0]" },
      '[name="pages[1].sections[0]~from"][value="1"]',
    ],
  ])(
    "refuses a stale save of %s, keeps every choice, and saves over only when asked",
    async (part, fill, kept) => {
      const { jar } = await signIn(stack.users.member);
      const { site, id, first } = await siteWith(jar, FIXTURE);
      const older = await (await call(editing(site, part), { jar })).text();
      await saveThroughApi(id, FIXTURE, first);
      // A move changes the form only: press it, then Save from the stale form.
      const changed =
        "intent" in fill
          ? await (
              await submit(editing(site, part), jar, fill, { origin }, older)
            ).text()
          : older;
      const stale = await (
        await submit(
          editing(site, part),
          jar,
          "intent" in fill ? {} : fill,
          { origin },
          changed,
        )
      ).text();

      expect(stale).toContain("Someone else saved this site");
      expect(
        new JSDOM(stale).window.document.querySelector(`main form ${kept}`),
      ).not.toBeNull();
      const mine = await (
        await submit(
          editing(site, part),
          jar,
          { intent: "overwrite" },
          { origin },
          stale,
        )
      ).text();
      expect(mine).toContain("Saved as version 3.");
    },
  );

  it("answers not found for an unknown structure part", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site } = await siteWith(jar, FIXTURE);

    expect((await call(editing(site, "sections:gone"), { jar })).status).toBe(
      404,
    );
    expect(
      (await call(editing(site, "sections:__proto__"), { jar })).status,
    ).toBe(404);
  });
});

describe("the site editor's workspace", () => {
  const parse = (html: string): Document => new JSDOM(html).window.document;
  const link = (a: Element) => [
    a.textContent,
    a.getAttribute("href"),
    a.getAttribute("aria-current"),
  ];
  const disclosureOf = (document: Document) =>
    document.querySelector("#site-file")?.closest("details");

  /** What the save bar says, and in which role, before its Save button. */
  function saveBar(document: Document) {
    const button = document.querySelector(
      '#inspector form button[value="save"]:not([tabindex])',
    );
    return {
      button: button?.textContent,
      said: [...(button?.parentElement?.children ?? [])]
        .filter((element) => element !== button)
        .map((element) => [element.getAttribute("role"), element.textContent]),
    };
  }

  it("lays out the parts, the preview and the inspector in that order, with no id repeated", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site } = await siteWith(jar, FIXTURE);

    for (const path of [
      site,
      editing(site, "business"),
      editing(site, "page:"),
      editing(site, "sections:quote"),
    ]) {
      const document = parse(await (await call(path, { jar })).text());
      const regions = [
        document.querySelector('nav[aria-labelledby="parts-title"]'),
        document.querySelector("#site-file"),
        document.querySelector('a[href="#inspector"]'),
        document.querySelector('nav[aria-labelledby="pages-label"]'),
        document.querySelector('nav[aria-labelledby="widths-label"]'),
        document.querySelector("main iframe"),
        document.querySelector("section#inspector"),
      ];
      const all = [...document.querySelectorAll("*")];
      const places = regions.map((region) =>
        region === null ? -1 : all.indexOf(region),
      );
      const ids = all.flatMap(({ id }) => (id === "" ? [] : [id]));

      expect([path, places.includes(-1)]).toEqual([path, false]);
      expect([path, places]).toEqual([path, places.toSorted((a, b) => a - b)]);
      expect([path, ids.length]).toEqual([path, new Set(ids).size]);
    }
  });

  it("offers every part in the column and in the picker alike, marking the open one in both", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site } = await siteWith(jar, FIXTURE);
    const id = site.slice("/sites/".length);
    const file = await fixtureFile(FIXTURE);
    const parts = [...partsOf(file), ...structureOf(file)];

    for (const open of [undefined, ...parts]) {
      const document = parse(
        await (
          await call(open === undefined ? site : editing(site, open), { jar })
        ).text(),
      );
      const nav = document.querySelector('nav[aria-labelledby="parts-title"]');
      const picker = nav?.querySelector("details");
      const [column, folded] = [
        [...(nav?.querySelectorAll("a") ?? [])].filter(
          (a) => a.closest("details") === null,
        ),
        [...(picker?.querySelectorAll("a") ?? [])],
      ].map((links) => links.map(link));
      const marked = column?.filter(([, , current]) => current !== null);

      expect([open, folded]).toEqual([open, column]);
      expect(
        column?.map(([, href]) =>
          new URL(href ?? "", origin).searchParams.get("part"),
        ),
      ).toEqual(parts);
      expect(
        column?.every(([, href]) => href?.startsWith(`/sites/${id}?`)),
      ).toBe(true);
      expect(
        marked?.map(([, href, current]) => [
          new URL(href ?? "", origin).searchParams.get("part"),
          current,
        ]),
      ).toEqual(open === undefined ? [] : [[open, "page"]]);
      expect(picker?.hasAttribute("open")).toBe(false);
      expect(picker?.querySelector("summary")?.textContent).toBe(
        `Part: ${marked?.[0]?.[0] ?? "none chosen"}`,
      );
      expect(nav?.querySelectorAll("ul [id], details[id]").length).toBe(0);
    }
  });

  it("opens the form that saves a site file when there is no version or an answer to show, and folds it away otherwise", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const open = async (response: Response | Promise<Response>) => {
      const document = parse(await (await response).text());
      return disclosureOf(document)?.hasAttribute("open");
    };
    const file = async () => ({ site_file: await siteFile(FIXTURE) });

    const none = await (await call(site, { jar })).text();
    const refused = await submit(site, jar, {
      site_file: new File(["x"], "site.json"),
    });
    const first = await submit(site, jar, await file());
    const loaded = await (await call(site, { jar })).text();
    const second = await submit(site, jar, await file());
    const stale = await submit(site, jar, await file(), { origin }, loaded);

    expect(parse(none).querySelector("#inspector")).toBeNull();
    expect(parse(none).querySelector('a[href="#inspector"]')).toBeNull();
    expect(disclosureOf(parse(none))?.hasAttribute("open")).toBe(true);
    expect(await open(refused)).toBe(true);
    expect(await open(first)).toBe(true);
    expect(disclosureOf(parse(loaded))?.hasAttribute("open")).toBe(false);
    expect(await open(second)).toBe(true);
    expect(await open(stale)).toBe(true);
    expect(await open(call(editing(site, "look"), { jar }))).toBe(false);
  });

  it.each([
    {
      part: "business",
      label: "Business",
      refuse: { "business.tagline": "" },
      change: { part: "page:quote", intent: "add:pages[1].sections[2].items" },
    },
    {
      part: "sections:quote",
      label: "Sections on Quote and hours",
      refuse: { "pages[1].sections[0].layout": "gone" },
      change: {
        part: "sections:quote",
        intent: "down:pages[1].sections[0]",
      },
    },
  ])(
    "says how a save went in the save bar of $part, and only what the action answered",
    async ({ part, label, refuse, change }) => {
      const { jar } = await signIn(stack.users.member);
      const { site, id, first } = await siteWith(jar, FIXTURE);
      const path = editing(site, part);
      const older = await (await call(path, { jar })).text();
      const button = `Save ${label}`;
      const post = async (
        fill: Readonly<Record<string, string>>,
        loaded?: string,
        to = path,
      ) => {
        const html = await (
          await submit(to, jar, fill, { origin }, loaded)
        ).text();
        return { html, document: parse(html) };
      };

      const opened = parse(older);
      const refused = await post(refuse);
      const changed = await post(
        { intent: change.intent },
        undefined,
        editing(site, change.part),
      );
      await saveThroughApi(id, FIXTURE, first);
      const stale = await post({}, older);
      const again = await post({}, stale.html);
      const mine = await post({ intent: "overwrite" }, again.html);

      // With JavaScript off each posts to this page, and names it: an address
      // left with a fragment would keep the answer from taking the focus.
      for (const document of [opened, refused.document, stale.document]) {
        const action = document
          .querySelector("#inspector form")
          ?.getAttribute("action");
        const to = new URL(action ?? "", origin);
        expect(to.pathname).toBe(site);
        expect([...to.searchParams]).toEqual([["part", part]]);
        expect(action).not.toContain("#");
      }
      // Opening a part says nothing about saving, and takes no focus.
      expect(saveBar(opened)).toEqual({ button, said: [] });
      expect(opened.querySelector("[autofocus]")).toBeNull();
      // Refused: the summary above the fields says so, and has the focus.
      expect(saveBar(refused.document)).toEqual({ button, said: [] });
      expect(
        refused.document.querySelector("#inspector [autofocus]")?.textContent,
      ).toContain("Nothing was saved.");
      // A change to the form isn't a save: its own line says so.
      expect(saveBar(changed.document).said).toEqual([]);
      expect(changed.html).toContain("Nothing is saved until you press Save.");
      // Someone else saved: the panel has the focus and both actions, and a
      // plain Save is refused again.
      for (const { document } of [stale, again]) {
        const panel = document.querySelector('#inspector [role="alert"]');
        expect(saveBar(document)).toEqual({
          button,
          said: [[null, "Not saved: someone else saved a newer version."]],
        });
        expect(panel?.hasAttribute("autofocus")).toBe(true);
        expect(panel?.querySelector("h3")?.textContent).toBe(
          "Someone else saved this site",
        );
        expect(panel?.querySelector("a")?.textContent).toBe(
          "Open the newest version in a new tab",
        );
        expect(panel?.querySelector("button")?.textContent).toBe(
          "Save mine as the newest version",
        );
      }
      // Saved: said once, in the bar, with the focus.
      const said = mine.document.querySelectorAll("[autofocus]");
      expect(saveBar(mine.document)).toEqual({
        button,
        said: [["status", "Saved as version 3. The preview shows it."]],
      });
      expect(said.length).toBe(1);
      expect(said[0]?.getAttribute("role")).toBe("status");
      expect(said[0]?.getAttribute("tabindex")).toBe("-1");
    },
  );

  it("keeps what was typed when the page in the address is gone from the newest version", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site, id, first } = await siteWith(jar, FIXTURE);
    const path = `${editing(site, "business")}&page=quote&width=768`;
    const loaded = await (await call(path, { jar })).text();
    // Another site's file, saved as this one's next version: no such page.
    await saveThroughApi(
      id,
      "fixtures/sites/fern-and-fade-studio/site.json",
      first,
    );

    const answer = await (
      await submit(
        path,
        jar,
        { "business.trade": "hedge care" },
        { origin },
        loaded,
      )
    ).text();

    expect(answer).toContain("Someone else saved this site");
    expect(
      parse(answer)
        .querySelector('[name="business.trade"]')
        ?.getAttribute("value"),
    ).toBe("hedge care");
  });

  it("keeps the parts and the preview for an archived client, with no form to save", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site } = await siteWith(jar, FIXTURE);
    const before = await documentAt(site, jar);
    const client = [...before.querySelectorAll("main a")]
      .map((a) => a.getAttribute("href") ?? "")
      .find((href) => /^\/clients\/[0-9a-f-]{36}$/.test(href));
    await archive(client ?? "");

    for (const part of ["business", "look"]) {
      const document = await documentAt(editing(site, part), jar);
      const said = "This site's client is archived: nothing can be saved.";

      expect(document.querySelector("main form")).toBeNull();
      expect(document.querySelector("#inspector")?.textContent).toContain(said);
      expect(document.querySelector("nav + details")?.textContent).toContain(
        said,
      );
      expect(document.querySelector("main iframe")).not.toBeNull();
      expect(document.querySelectorAll("nav details a").length).toBeGreaterThan(
        0,
      );
    }
  });

  it("offers no build and no publishing, and frames each width as it always has", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site, id, first } = await siteWith(jar, FIXTURE);

    for (const width of ["375", "768", "1280"]) {
      const document = parse(
        await (
          await call(`${site}?part=business&page=quote&width=${width}`, { jar })
        ).text(),
      );
      const frame = document.querySelector("main iframe");
      const pressable = [
        ...document.querySelectorAll("main a, main button, main summary"),
      ].map((element) => element.textContent);

      expect(pressable.filter((text) => /build|publish/i.test(text))).toEqual(
        [],
      );
      expect(
        ["src", "width", "sandbox", "style"].map((name) =>
          frame?.getAttribute(name),
        ),
      ).toEqual([
        `/api/sites/${id}/frame/${first}?page=quote&width=${width}`,
        width,
        PREVIEW_SANDBOX,
        null,
      ]);
    }
  });
});

describe("the current version", () => {
  it("is none before the first save, then the newest, whoever saved it", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const id = site.slice("/sites/".length);
    const ask = async (): Promise<unknown> => {
      const response = await call(`${site}/current`, { jar });
      expect(response.headers.get("content-type")).toMatch(
        /^application\/json/,
      );
      expect(response.headers.get("cache-control")).toContain("no-store");
      return response.json();
    };

    expect(await ask()).toEqual({ versionId: null, number: null });
    const first = await saveThroughApi(id, FIXTURE, null);
    expect(await ask()).toEqual({ versionId: first.id, number: 1 });
    const second = await saveThroughApi(id, SAMPLE, first.id);
    expect(await ask()).toEqual({ versionId: second.id, number: 2 });
    // The site's page now shows the newer version too.
    expect(frameOf(await (await call(site, { jar })).text())).toContain(
      `/frame/${second.id}?`,
    );
  });

  it("answers not found for an unknown or malformed site", async () => {
    const { jar } = await signIn(stack.users.member);

    for (const path of [`/sites/${UNKNOWN}/current`, "/sites/x/current"]) {
      const response = await call(path, { jar });
      expect([path, response.status]).toEqual([path, 404]);
    }
  });
});

describe("the preview frame", () => {
  async function savedSite(
    path = FIXTURE,
    change?: (file: Record<string, unknown>) => void,
  ): Promise<{ jar: Jar; site: string; frame: string }> {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const html = await (
      await submit(site, jar, { site_file: await siteFile(path, change) })
    ).text();
    return { jar, site, frame: frameOf(html) ?? "" };
  }

  it("renders every page in preview mode, asking nothing of anyone, under its own headers", async () => {
    const { jar, site, frame } = await savedSite(SAMPLE);
    const id = site.slice("/sites/".length);

    for (const slug of ["", "contact"]) {
      const path = frame.replace(/\?page=[^&]*/, `?page=${slug}`);
      const response = await call(path, { jar });
      const html = await response.text();
      const doc = new JSDOM(html).window.document;

      expect([slug, response.status]).toEqual([slug, 200]);
      expectFrameHeaders(response);
      expect(response.headers.get("content-type")).toMatch(/^text\/html/);
      // Placeholders are flagged, as in preview mode.
      expect(doc.querySelectorAll("[data-placeholder]").length).toBeGreaterThan(
        0,
      );
      // Media are stand-ins and fonts are inline: nothing has an address.
      for (const element of doc.querySelectorAll("img, video, source, track")) {
        for (const name of ["src", "poster", "srcset"]) {
          const value = element.getAttribute(name);
          if (value !== null) expect(value).toMatch(/^data:/);
        }
      }
      expect(doc.querySelector("link[rel=preload]")).toBeNull();
      expect(html).toContain("src:url(data:font/woff2;base64,");
      // The site's own pages open the preview of them, in the top window.
      expect(doc.querySelector("base")?.getAttribute("target")).toBe("_blank");
      for (const link of doc.querySelectorAll('nav[aria-label="Main"] a')) {
        expect(link.getAttribute("target")).toBe("_top");
        expect(link.getAttribute("href")).toMatch(
          new RegExp(`^/sites/${id}\\?page=[a-z-]*&width=375$`),
        );
      }
    }
  });

  it("answers HEAD with no body, and nothing but GET and HEAD", async () => {
    const { jar, frame } = await savedSite();

    const head = await call(frame, { jar, method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const response = await call(frame, { jar, method, headers: { origin } });
      expect([method, response.status]).toEqual([method, 405]);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expectFrameHeaders(response);
    }
  });

  it("answers not found, under its own headers, for anything that isn't a page of a version of that site", async () => {
    const { jar, frame } = await savedSite();
    const other = await savedSite();
    const otherVersion = /frame\/([0-9a-f-]{36})/.exec(other.frame)?.[1] ?? "";
    const paths = [
      frame.replace(/frame\/[0-9a-f-]{36}/, `frame/${UNKNOWN}`),
      frame.replace(/frame\/[0-9a-f-]{36}/, `frame/${otherVersion}`),
      frame.replace(/sites\/[0-9a-f-]{36}/, `sites/${UNKNOWN}`),
      frame.replace(/frame\/[0-9a-f-]{36}/, "frame/not-an-id"),
      frame.replace(/\?page=[^&]*/, "?page=gone"),
      frame.replace(/\?page=[^&]*/, "?page=constructor"),
    ];

    for (const path of paths) {
      const response = await call(path, { jar });
      expect([path, response.status]).toEqual([path, 404]);
      expectFrameHeaders(response);
      expect(await response.text()).not.toContain("Clovermint");
    }
  });

  it("shows someone who isn't on the team only that their session ended", async () => {
    const { frame } = await savedSite();
    const { jar } = await signIn(stack.users.stranger);
    const response = await call(frame, { jar });
    const html = await response.text();

    expect(response.status).toBe(401);
    expectFrameHeaders(response);
    expect(html).toContain("Your session ended: reload the page.");
    expect(html).not.toContain("Clovermint");
  });

  it("takes no token but the proxy's: a forged header is replaced, and no session is no preview", async () => {
    const { frame } = await savedSite();

    const forged = await call(frame, {
      headers: { "x-taban-access-token": "forged" },
    });

    expect(forged.status).toBe(307);
    expect(target(forged)).toMatch(/^\/login\?next=/);
  });

  it("escapes a hostile site file, and runs no script of its own", async () => {
    const hostile =
      '</title></style><script>parent.document.title="x"</script>';
    const { jar, frame } = await savedSite(SAMPLE, (file) => {
      const business = file.business as Record<string, unknown>;
      business.name = hostile;
      const pages = file.pages as Record<string, unknown>[];
      if (pages[1] !== undefined)
        pages[1].nav_label = '"><img src=x onerror=alert(1)>';
    });
    const html = await (await call(frame, { jar })).text();

    expect(html).not.toContain(hostile);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;/title&gt;&lt;/style&gt;&lt;script&gt;");
    expect(html).not.toMatch(/<script(?! data-hero-video)/);
  });
});

describe("accessibility", () => {
  async function violations(path: string, jar?: Jar): Promise<string[]> {
    return violationsIn(await (await call(path, { jar })).text());
  }

  async function violationsIn(html: string): Promise<string[]> {
    const dom = new JSDOM(html, { runScripts: "outside-only" });
    dom.window.eval(axe.source);
    const runner = (dom.window as unknown as { axe: typeof axe }).axe;
    const result = await runner.run(dom.window.document, {
      // jsdom has no layout, so contrast is checked in the real-browser run.
      rules: { "color-contrast": { enabled: false } },
    });
    return result.violations.map((v) => `${v.id}: ${v.help}`);
  }

  it("finds nothing wrong on the login page", async () => {
    expect(await violations("/login?error=credentials")).toEqual([]);
  });

  it("finds nothing wrong on the home page", async () => {
    const { jar } = await signIn(stack.users.member);

    expect(await violations("/", jar)).toEqual([]);
  });

  it("finds nothing wrong on the clients pages", async () => {
    const { jar } = await signIn(stack.users.member);
    const added = target(await submit("/clients/new", jar, CLIENT)) ?? "";

    for (const path of ["/clients", "/clients/new", added]) {
      expect([path, await violations(path, jar)]).toEqual([path, []]);
    }
  });

  it("finds nothing wrong on a client's page in any state, or on a refused site name", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const found: [string, string[]][] = [];
    const look = async (state: string) => {
      found.push([state, await violations(client, jar)]);
    };

    await look("no intake");
    await submit(`${client}/intake/edit`, jar, {});
    await look("a draft");
    await submit(`${client}/intake/edit`, jar, INTAKE);
    await look("complete, no site");
    const refused = await (await submit(client, jar, { name: "" })).text();
    found.push(["a refused site name", await violationsIn(refused)]);
    await submit(client, jar, { name: "Main site" });
    await look("complete, with a site");
    await archive(client);
    await look("archived");

    expect(found.filter(([, wrong]) => wrong.length > 0)).toEqual([]);
    expect(refused).toContain("Give the site a name.");
  });

  it("finds nothing wrong on the intake pages, in every state", async () => {
    const { jar } = await signIn(stack.users.member);
    const client = await addClient(jar);
    const path = `${client}/intake/edit`;
    const older = await (await call(path, { jar })).text();
    const pages = [path, `${client}/intake`];
    await submit(path, jar, INTAKE);
    pages.push(path, `${client}/intake`);

    for (const page of pages) {
      expect([page, await violations(page, jar)]).toEqual([page, []]);
    }
    for (const html of [
      await (
        await submit(path, jar, { ...INTAKE, "contact.phone": "1" })
      ).text(),
      await (await submit(path, jar, INTAKE, { origin }, older)).text(),
    ]) {
      expect(await violationsIn(html)).toEqual([]);
    }
  });

  it("finds nothing wrong on a site's page, before and after its first version, and on a refused file", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const client =
      /href="(\/clients\/[0-9a-f-]{36})"/.exec(
        await (await call(site, { jar })).text(),
      )?.[1] ?? "";

    expect(await violations(site, jar)).toEqual([]);
    expect(await violations(client, jar)).toEqual([]);
    const refused = await (
      await submit(site, jar, { site_file: new File(["x"], "site.json") })
    ).text();
    expect(await violationsIn(refused)).toEqual([]);
    await submit(site, jar, { site_file: await siteFile(FIXTURE) });
    expect(await violations(site, jar)).toEqual([]);
  });

  it("finds nothing wrong in the content editor, open, refused and stale", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const id = site.slice("/sites/".length);
    const first = await saveThroughApi(id, SAMPLE, null);

    for (const part of ["business", "page:", "page:contact", "media"]) {
      const path = editing(site, part);
      expect([path, await violations(path, jar)]).toEqual([path, []]);
    }
    const older = await (await call(editing(site, "business"), { jar })).text();
    const refused = await (
      await submit(editing(site, "business"), jar, {
        "business.tagline": "",
        "business.lead_email": "not an email",
      })
    ).text();
    expect(await violationsIn(refused)).toEqual([]);
    await saveThroughApi(id, SAMPLE, first.id);
    const stale = await (
      await submit(editing(site, "business"), jar, {}, { origin }, older)
    ).text();
    expect(stale).toContain("Someone else saved this site");
    expect(await violationsIn(stale)).toEqual([]);
  }, 60_000);

  it("finds nothing wrong in the structure controls, open, with the colour panel, and asking to remove", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    await saveThroughApi(site.slice("/sites/".length), SAMPLE, null);

    for (const part of ["look", "action", "sections:", "sections:contact"]) {
      const path = editing(site, part);
      expect([path, await violations(path, jar)]).toEqual([path, []]);
    }
    const panel = await (
      await submit(editing(site, "look"), jar, {
        "theme.primary_colour": "#ffcc00",
      })
    ).text();
    const asked = await (
      await submit(editing(site, "sections:contact"), jar, {
        intent: "remove:pages[1].sections[3]",
      })
    ).text();
    expect(panel).toContain("That primary colour doesn't read well");
    expect(asked).toContain("Yes, remove it");
    expect(await violationsIn(panel)).toEqual([]);
    expect(await violationsIn(asked)).toEqual([]);
  }, 60_000);

  it("finds nothing wrong on a refused form", async () => {
    const { jar } = await signIn(stack.users.member);
    const html = await (
      await submit("/clients/new", jar, { ...CLIENT, name: "" })
    ).text();
    const dom = new JSDOM(html, { runScripts: "outside-only" });
    dom.window.eval(axe.source);
    const runner = (dom.window as unknown as { axe: typeof axe }).axe;
    const result = await runner.run(dom.window.document, {
      rules: { "color-contrast": { enabled: false } },
    });

    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe("secrets", () => {
  it("never appear in a log, a cookie name or a URL", async () => {
    const { jar } = await signIn(stack.users.member);
    await call("/", { jar });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const logs = output.join("");
    const passwords = Object.values(stack.users).map((user) => user.password);

    for (const password of passwords) {
      expect(logs).not.toContain(password);
      for (const location of locations)
        expect(location).not.toContain(password);
    }
    expect(logs).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/);
    for (const location of locations)
      expect(location).not.toMatch(/eyJ|access_token|refresh_token/);
    for (const cookie of setCookies)
      expect(cookie.split("=")[0]).not.toMatch(/token/i);
  });

  it("never put a site file's content in a log", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    const html = await (
      await submit(site, jar, { site_file: await siteFile(FIXTURE) })
    ).text();
    await call(frameOf(html) ?? "/", { jar });
    await submit(site, jar, {
      site_file: await siteFile(FIXTURE, (file) => {
        file.pages = "none";
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const logs = output.join("");

    for (const text of ["Clovermint", "first cut", "Main site"])
      expect(logs).not.toContain(text);
  });

  it("never put a colour or a choice posted to the structure controls in a log", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    await saveThroughApi(site.slice("/sites/".length), FIXTURE, null);
    await submit(editing(site, "look"), jar, {
      "theme.primary_colour": "#fedc01",
      "theme.accent_colour": "#0b1c2d",
    });
    await submit(editing(site, "sections:quote"), jar, {
      intent: "add-section",
      new_section: "reviews:featured",
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const logs = output.join("");

    for (const text of ["fedc01", "0b1c2d", "reviews:featured", "Clovermint"])
      expect(logs).not.toContain(text);
  });

  it("never put what is typed in the content editor in a log", async () => {
    const { jar } = await signIn(stack.users.member);
    const site = await addSite(jar);
    await saveThroughApi(site.slice("/sites/".length), FIXTURE, null);
    await submit(editing(site, "business"), jar, {
      "business.tagline": "Typed-words-only-the-form-sees",
    });
    await submit(editing(site, "business"), jar, {
      "business.lead_email": "refused-typed-address",
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const logs = output.join("");

    for (const text of [
      "Typed-words-only-the-form-sees",
      "refused-typed-address",
      "Clovermint",
    ])
      expect(logs).not.toContain(text);
  });
});

// --- the API down at Save ---------------------------------------------------------------

/** Every request dropped, or only those under a path, whatever the method. */
const ALL: Rule = { answer: { kind: "drop" } };
const under = (path: RegExp): Rule => ({ path, answer: { kind: "drop" } });

/** What a server action takes (`next.config.ts`). */
const BODY_LIMIT = 256 * 1024;

/** How many times a form would post the version it was opened from. */
function versionsIn(html: string, path: string): number {
  const values = [...formOf(html, path, {}).body.values()];
  return values
    .map((value) => (typeof value === "string" ? value : ""))
    .reduce((sum, value) => sum + value.split(/\\?"file\\?":\{/).length - 1, 0);
}

/** A form's own fields as it would post them now, without React's or the version. */
function fieldsOf(
  html: string,
  path: string,
  fill: Readonly<Record<string, string | File>> = {},
): string[] {
  return [...formOf(html, path, fill).body]
    .filter(
      ([name]) => !name.startsWith("$ACTION") && name !== "opened_version",
    )
    .map(
      ([name, value]) =>
        `${name}=${typeof value === "string" ? value.replaceAll("\r\n", "\n") : "file"}`,
    )
    .sort();
}

/** Headings more than one level below the one before them. */
function headingJumps(document: Document): number {
  const levels = [
    ...document.querySelectorAll("main :is(h1, h2, h3, h4, h5, h6)"),
  ].map((heading) => Number(heading.tagName.slice(1)));
  return levels.filter((level, at) => level > (levels[at - 1] ?? 0) + 1).length;
}

/** What is wrong with a page that should show a failure and the form as sent. */
function pageWithForm(html: string): readonly unknown[] {
  const { document } = new JSDOM(html).window;
  return [
    document.querySelectorAll("main form").length,
    document.querySelectorAll("main h1").length,
    document.querySelector("main form [role=alert]") !== null ||
      document.querySelector("main [role=alert]") !== null,
    document.querySelectorAll("main details:not([open]) form").length,
    headingJumps(document),
  ];
}

describe("the API down at Save, with JavaScript off", () => {
  interface Place {
    readonly client: string;
    readonly site: string;
  }
  interface Case {
    readonly what: string;
    readonly path: (place: Place) => string;
    readonly typed: Readonly<Record<string, string>>;
    /** What is stored once the API is back, and words that must be in it. */
    readonly stored: readonly string[];
    readonly read: (place: Place, answer: Response) => Promise<unknown>;
  }

  async function readApi(path: string): Promise<unknown> {
    const response = await fetch(`${stack.base_url}/v1${path}`, {
      headers: { authorization: `Bearer ${await apiToken(stack.users.admin)}` },
    });
    return response.json();
  }
  const readSite = ({ site }: Place) => readApi(site);
  const part =
    (key: string) =>
    ({ site }: Place) =>
      editing(site, key);

  const CASES: readonly Case[] = [
    {
      what: "a new client",
      path: () => "/clients/new",
      typed: {
        ...CLIENT,
        phone: "+15555550123",
        business_kind: "food",
        status: "active",
        notes: "First line\nSecond line",
      },
      stored: ["Rowan Fictional", "food", "active", "Second line"],
      read: (_, answer) => readApi(target(answer) ?? ""),
    },
    {
      what: "a new site",
      path: ({ client }) => client,
      typed: { name: "Summer site" },
      stored: ["Summer site"],
      read: (_, answer) => readApi(target(answer) ?? ""),
    },
    {
      what: "the intake",
      path: ({ client }) => `${client}/intake/edit`,
      typed: {
        "business.kind": "food",
        "business.serves": "both",
        package: "business_site",
        "contact.booking_url.none": "on",
        "business.service_areas": "Larkmoor\nPenny Hill",
        notes: "Closed in August",
      },
      stored: ["food", "both", "business_site", "Penny Hill", "August"],
      read: ({ client }) => readApi(`${client}/intake`),
    },
    {
      what: "a site's business",
      path: part("business"),
      typed: {
        "business.trade": "typed trade",
        "business.kind": "food",
      },
      stored: ["typed trade", '"kind":"food"'],
      read: readSite,
    },
    {
      what: "a page's words",
      path: part("page:"),
      typed: { "pages[0].nav_label": "Typed label" },
      stored: ["Typed label"],
      read: readSite,
    },
    {
      what: "the look",
      path: part("look"),
      typed: { "theme.motion": "none" },
      stored: ['"motion":"none"'],
      read: readSite,
    },
    {
      what: "the main button",
      path: part("action"),
      typed: { primary_action: "call" },
      stored: ['"primary_action":"call"'],
      read: readSite,
    },
    {
      what: "a page's sections",
      path: part("sections:contact"),
      typed: { "pages[1].sections[3].hidden": "on", new_section_at: "1" },
      stored: ['"hidden":true'],
      read: readSite,
    },
  ];

  /** A client with a site holding the full sample. */
  async function place(jar: Jar): Promise<Place> {
    const client = await addClient(jar);
    const site = target(await submit(client, jar, { name: "Main site" })) ?? "";
    await saveThroughApi(site.slice("/sites/".length), SAMPLE, null);
    return { client, site };
  }

  it.each(CASES)(
    "keeps $what on the page as typed, asks the API nothing, and saves it once back",
    async ({ path: at, typed, stored, read }) => {
      const { jar } = await signIn(stack.users.member);
      const where = await place(jar);
      const path = at(where);
      const html = await (await call(path, { jar })).text();

      proxy.use(ALL);
      const first = await submit(path, jar, typed, { origin }, html);
      const down = await first.text();
      // Once more, untouched: the answer is enough to draw the next one from.
      const again = await (
        await submit(path, jar, {}, { origin }, down)
      ).text();
      const forwarded = proxy.forwarded;
      proxy.use();

      const sent = fieldsOf(html, path, typed);
      expect(fieldsOf(down, path)).toEqual(sent);
      expect(fieldsOf(again, path)).toEqual(sent);
      expect(forwarded).toBe(0);
      expect(pageWithForm(down)).toEqual([1, 1, true, 0, 0]);
      // Never for a form that doesn't need it. An answer has it twice: in the
      // field the next post is read from, and in what that field is drawn from.
      const carried = path.includes("part=") ? 1 : 0;
      expect([html, down, again].map((one) => versionsIn(one, path))).toEqual([
        carried,
        2 * carried,
        2 * carried,
      ]);
      expect(down).not.toMatch(/Saved as version|sentinel/);

      const saved = await submit(path, jar, {}, { origin }, again);
      const text = JSON.stringify(await read(where, saved));
      for (const value of stored)
        expect(text).toContain(value.replaceAll("\n", "\\n"));
    },
    30_000,
  );

  it.each(CASES.slice(1))(
    "keeps $what when the membership check passes and the page then can't load",
    async ({ path: at, typed }) => {
      const { jar } = await signIn(stack.users.member);
      const where = await place(jar);
      const path = at(where);
      const html = await (await call(path, { jar })).text();

      proxy.use(under(/^\/v1\/(clients|sites)\//));
      const down = await (
        await submit(path, jar, typed, { origin }, html)
      ).text();
      const forwarded = proxy.forwarded;

      expect(fieldsOf(down, path)).toEqual(fieldsOf(html, path, typed));
      expect(forwarded).toBeGreaterThan(0);
      expect(pageWithForm(down)).toEqual([1, 1, true, 0, 0]);
    },
    30_000,
  );

  it("keeps a field marked as still to fill in, with its note", async () => {
    const { jar } = await signIn(stack.users.member);
    const where = await place(jar);
    const path = editing(where.site, "business");

    const html = await (await call(path, { jar })).text();
    proxy.use(ALL);
    const marked = {
      "business.tagline~mark": "on",
      "business.tagline~note": "Ask Rowan",
    };
    const down = await (
      await submit(path, jar, marked, { origin }, html)
    ).text();
    proxy.use();
    await submit(path, jar, {}, { origin }, down);

    expect(fieldsOf(down, path)).toContain(
      "business.tagline~placeholder=Ask Rowan",
    );
    expect(JSON.stringify(await readApi(where.site))).toContain(
      '"tagline":{"placeholder":true,"note":"Ask Rowan"}',
    );
  }, 30_000);

  it("keeps a refused form when only the site's client can't be read", async () => {
    const { jar } = await signIn(stack.users.member);
    const path = editing((await place(jar)).site, "business");
    const html = await (await call(path, { jar })).text();
    const typed = { "business.trade": "typed trade", "business.name": "" };

    proxy.use(under(/^\/v1\/clients\//));
    const down = await (
      await submit(path, jar, typed, { origin }, html)
    ).text();

    expect(fieldsOf(down, path)).toEqual(fieldsOf(html, path, typed));
    expect(pageWithForm(down)).toEqual([1, 1, true, 0, 0]);
  }, 30_000);

  it("keeps a version's note, says to choose the file again, and still refuses a stale save", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site } = await place(jar);
    const html = await (await call(site, { jar })).text();
    const fill = { note: "Typed note", site_file: await siteFile(SAMPLE) };

    for (const rule of [
      ALL,
      under(/^\/v1\/sites\//),
      under(/^\/v1\/(clients\/|sites\/[^/]+\/versions)/),
    ]) {
      proxy.use(rule);
      const down = await (
        await submit(site, jar, fill, { origin }, html)
      ).text();
      proxy.use();
      // All but the file: a browser can't be given one back.
      expect(fieldsOf(down, site)).toEqual(
        fieldsOf(html, site, { note: fill.note, site_file: "" }),
      );
      expect(down).toContain("choose it again");
      expect(pageWithForm(down)).toEqual([1, 1, true, 0, 0]);

      const saved = await submit(
        site,
        jar,
        { site_file: fill.site_file },
        { origin },
        down,
      );
      const text = await saved.text();
      // The first pass saves version 2; the others are then stale, as before.
      expect(text).toMatch(
        rule === ALL ? /Saved as version 2\./ : /a newer version was saved/,
      );
    }
  }, 60_000);

  it("shows only the problem on a plain visit, as before", async () => {
    const { jar } = await signIn(stack.users.member);
    const where = await place(jar);

    proxy.use(ALL);
    for (const path of [
      "/clients/new",
      where.client,
      `${where.client}/intake/edit`,
      where.site,
      editing(where.site, "business"),
      editing(where.site, "look"),
      `/sites/${UNKNOWN}`,
      "/clients/nope",
    ]) {
      const response = await call(path, { jar });
      const { document } = new JSDOM(await response.text()).window;
      expect([
        path,
        response.status,
        document.querySelectorAll("main form, main input").length,
        document.querySelectorAll("main h1").length,
      ]).toEqual([path, 200, 0, 1]);
    }
  }, 30_000);

  it("still sends a signed-out visitor to sign in, and someone not on the team away, with no form", async () => {
    const { jar } = await signIn(stack.users.member);
    const { jar: stranger } = await signIn(stack.users.stranger);
    const where = await place(jar);

    for (const { path: at, typed } of CASES) {
      const path = at(where);
      const html = await (await call(path, { jar })).text();
      proxy.use();
      const away = await submit(path, stranger, typed, { origin }, html);
      const asked = proxy.forwarded;
      proxy.use(ALL);
      const out = await submit(path, new Jar(), typed, { origin }, html);
      const unasked = proxy.forwarded;
      proxy.use();

      expect([path, target(away)]).toEqual([path, "/not-on-team"]);
      // The proxy's own answer to any signed-out post, with nothing in it.
      expect([out.status, await out.text()]).toEqual([401, ""]);
      // Only the membership check itself.
      expect([asked, unasked]).toEqual([1, 0]);
    }
  }, 60_000);

  it("says so when a page is too big to be kept, shows no old values as typed, and saves as before", async () => {
    const { jar } = await signIn(stack.users.member);
    const { site } = await place(jar);
    const first = (await readApi(site)) as { current_version_id: string };
    await saveThroughApi(
      site.slice("/sites/".length),
      oversized(),
      first.current_version_id,
    );
    const path = editing(site, OVERSIZED_PART);
    const html = await (await call(path, { jar })).text();
    const typed = { "pages[1].nav_label": "Typed label" };

    proxy.use(ALL);
    const down = await (
      await submit(path, jar, typed, { origin }, html)
    ).text();
    const forwarded = proxy.forwarded;
    proxy.use();
    const main = new JSDOM(down).window.document.querySelector("main");
    await submit(path, jar, typed, { origin }, html);

    expect(versionsIn(html, path)).toBe(0);
    expect(main?.querySelectorAll("form, h1").length).toBe(1);
    expect(main?.querySelector("[role=alert]")?.textContent).toContain(
      "Nothing was saved, and what you typed couldn't be kept.",
    );
    expect(forwarded).toBe(0);
    expect(JSON.stringify(await readApi(site))).toContain("Typed label");
  }, 30_000);

  it("posts at most a quarter of what a server action takes, with the version, for every part of every fixture", async () => {
    const { jar } = await signIn(stack.users.member);
    let parts = 0;
    for (const fixture of [...FIXTURES, SAMPLE]) {
      const { site } = await place(jar);
      const id = site.slice("/sites/".length);
      const first = (await readApi(site)) as { current_version_id: string };
      await saveThroughApi(id, fixture, first.current_version_id);
      const file = JSON.parse(await readFile(join(ROOT, fixture), "utf8")) as {
        pages: { slug: string }[];
      };
      for (const key of [
        ...partsOf(file),
        "look",
        "action",
        ...file.pages.map((page) => `sections:${page.slug}`),
      ]) {
        const path = editing(site, key);
        const html = await (await call(path, { jar })).text();
        const { body, address } = formOf(html, path, {});
        const sent = new Request(address, { method: "POST", body });
        const bytes = (await sent.arrayBuffer()).byteLength;
        const state = [...body]
          .filter(([name]) => name.startsWith("$ACTION"))
          .map(([, value]) => (typeof value === "string" ? value : ""))
          .join("");
        // With JavaScript on, React posts the state a second time.
        const withScripts = bytes + Buffer.byteLength(state);
        expect([key, state.includes('"base"')]).toEqual([key, true]);
        // React's own fields name the action, and hold no more than its state.
        expect([key, state]).toEqual([
          key,
          expect.not.stringMatching(/"(tree|view|label|errors|jump|opened)"/),
        ]);
        expect([key, versionsIn(html, path)]).toEqual([key, 1]);
        expect([key, withScripts <= BODY_LIMIT / 4]).toEqual([key, true]);
        parts += 1;
      }
    }
    expect(parts).toBeGreaterThan(55);
  }, 120_000);
});

describe("an answer in its own page, with JavaScript off", () => {
  /** A site with the full sample, and its page for one part. */
  async function opened(user: User, key: string, file = SAMPLE) {
    const { jar } = await signIn(user);
    const site = await addSite(jar);
    const version = await saveThroughApi(
      site.slice("/sites/".length),
      file,
      null,
    );
    const path = editing(site, key);
    const html = await (await call(path, { jar })).text();
    return { jar, site, version, path, html };
  }
  const markersIn = (html: string) => [
    ...new Set(html.match(/marker-[ab]-[0-9]+-end/g)),
  ];

  /** A hundred idle connections would close under the posts that come next. */
  const NOT_KEPT = { connection: "close" };

  /** Posts all of these at once: which markers each whole response holds. */
  async function atOnce(
    posts: readonly {
      readonly path: string;
      readonly jar: Jar;
      readonly html: string;
      readonly marker: string;
      readonly fill: Readonly<Record<string, string>>;
    }[],
  ) {
    const answers = await Promise.all(
      posts.map(async ({ path, jar, html, fill }) =>
        (await submit(path, jar, fill, { origin, ...NOT_KEPT }, html)).text(),
      ),
    );
    expect(answers.map(markersIn)).toEqual(posts.map(({ marker }) => [marker]));
    return answers;
  }
  const fifty = Array.from({ length: 50 }, (_, index) => String(index));

  it("gives each of a hundred posts at once its own answer, and a plain visit none", async () => {
    const a = await opened(stack.users.member, "business");
    const b = await opened(stack.users.admin, "page:contact");

    // Refused for the empty name or label, so each answer shows its typing.
    const answers = await atOnce(
      fifty.flatMap((index) => {
        const [mine, other] = [
          `marker-a-${index}-end`,
          `marker-b-${index}-end`,
        ];
        return [
          {
            ...a,
            marker: mine,
            fill: { "business.name": "", "business.trade": mine },
          },
          {
            ...b,
            marker: other,
            fill: { "pages[1].nav_label": "", "pages[1].seo.title": other },
          },
        ];
      }),
    );
    for (const text of answers) expect(text).toContain("Fill this in");

    const visits = await Promise.all(
      [a, b].map(async ({ path, jar }) => (await call(path, { jar })).text()),
    );
    expect(visits.map(markersIn)).toEqual([[], []]);
  }, 60_000);

  it("does too for two members on the same site, part and version while the API is down", async () => {
    const a = await opened(stack.users.member, "business");
    const { jar } = await signIn(stack.users.admin);
    const b = {
      ...a,
      jar,
      html: await (await call(a.path, { jar })).text(),
    };
    const base = (html: string) =>
      formOf(html, a.path, {}).body.get("base_version_id");
    expect(base(b.html)).toBe(base(a.html));

    proxy.use(ALL);
    const answers = await atOnce(
      fifty.flatMap((index) =>
        [a, b].map((one, at) => {
          const marker = `marker-${at === 0 ? "a" : "b"}-${index}-end`;
          return { ...one, marker, fill: { "business.trade": marker } };
        }),
      ),
    );
    const visit = async (one: typeof a) =>
      (await call(one.path, { jar: one.jar })).text();
    const during = await Promise.all([a, b].map(visit));
    const forwarded = proxy.forwarded;
    proxy.use();
    const after = await Promise.all([a, b].map(visit));

    for (const text of answers) {
      const typed = fieldsOf(text, a.path).filter((one) =>
        one.includes("marker-"),
      );
      expect(typed).toHaveLength(1);
    }
    expect(forwarded).toBe(0);
    expect([...during, ...after].map(markersIn)).toEqual([[], [], [], []]);
  }, 60_000);

  it("is the page's new version after a save, with nothing of the post in React's state", async () => {
    const { jar, path, html } = await opened(stack.users.member, "business");
    const answer = await (
      await submit(
        path,
        jar,
        { "business.trade": "typed trade" },
        { origin },
        html,
      )
    ).text();

    expect(answer).toContain("Saved as version 2");
    expect(fieldsOf(answer, path)).toContain("business.trade=typed trade");
    const state = [...formOf(answer, path, {}).body]
      .filter(([name]) => name.startsWith("$ACTION"))
      .map(([, value]) => (typeof value === "string" ? value : ""))
      .join("");
    expect(state).toContain('"saved":2');
    expect(state).not.toMatch(/drawing|typed trade/);
  }, 30_000);

  it("is posted through the action's own reference, with no drawing beside it until an answer needs one", async () => {
    const { jar, path, html } = await opened(stack.users.member, "business");
    const typed = { "business.name": "", "business.trade": "typed trade" };
    const answer = await (
      await submit(path, jar, typed, { origin }, html)
    ).text();

    for (const page of [html, answer]) {
      const fields = [...formOf(page, path, {}).body].filter(([name]) =>
        name.startsWith("$ACTION"),
      );
      const names = fields.map(([name]) => name.replace(/[0-9]+/g, "n"));
      expect(names.sort()).toEqual([
        "$ACTION_KEY",
        "$ACTION_REF_n",
        "$ACTION_n:n",
        "$ACTION_n:n",
      ]);
      const text = JSON.stringify(fields);
      expect(text).toMatch(/\\"id\\":\\"[0-9a-f]{40,}/);
      const isAnswer = page === answer;
      expect(text.includes("drawing/1")).toBe(isAnswer);
      expect(text.includes("typed trade")).toBe(isAnswer);
      expect(text.length < 1_000).toBe(!isAnswer);
    }
    expect(answer).toContain("typed trade");
  }, 30_000);

  it("is the same whatever state the browser sends back", async () => {
    const mine = await opened(stack.users.member, "business");
    const other = await opened(stack.users.admin, "business", FIXTURE);
    const { jar, path, html } = mine;
    const typed = { "business.name": "", "business.trade": "typed trade" };
    const ids = {
      site: other.site.slice("/sites/".length),
      base: other.version.id,
    };
    const planted = {
      ...ids,
      site_id: ids.site,
      part: "media",
      answered: true,
      saved: 99,
      label: "Planted",
      tree: { kind: "group", legend: "Planted", children: [] },
      drawing: ["drawing/1", 0, [["label"]], [], [1, "Planted"]],
      with_scripts: "1",
      padding: "x".repeat(150_000),
    };
    const state = [...formOf(html, path, {}).body.keys()].find((name) =>
      /^\$ACTION_[0-9]+:1$/.test(name),
    );
    if (state === undefined) throw new Error("no state in the page");

    const answers = await Promise.all(
      [{}, planted].map(async (previous) => {
        const fill = { ...typed, [state]: JSON.stringify([previous]) };
        const answer = await submit(path, jar, fill, { origin }, html);
        return answer.text();
      }),
    );

    const [empty = "", hostile = ""] = answers;
    expect(fieldsOf(hostile, path)).toEqual(fieldsOf(empty, path));
    expect(fieldsOf(hostile, path)).toEqual(fieldsOf(html, path, typed));
    expect(hostile).not.toMatch(/Planted|version 99/);
  }, 30_000);

  it("of another site's form shows what was typed, and carries neither site's version", async () => {
    const mine = await opened(stack.users.member, "business");
    const other = await opened(stack.users.member, "business", FIXTURE);
    const typed = { "business.name": "", "business.trade": "typed trade" };
    const answer = await (
      await submit(
        mine.path,
        mine.jar,
        {
          site_id: other.site.slice("/sites/".length),
          base_version_id: other.version.id,
          ...typed,
        },
        { origin },
        mine.html,
      )
    ).text();

    const { body } = formOf(answer, mine.path, {});
    expect(body.get("business.trade")).toBe("typed trade");
    expect(body.get("business.name")).toBe("");
    // The next post is for this page's site, so its version can't be used.
    expect(body.get("site_id")).toBe(mine.site.slice("/sites/".length));
    expect(body.get("opened_version") ?? "").toBe("");
  }, 30_000);
});
