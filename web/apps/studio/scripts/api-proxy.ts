/**
 * A proxy between the team app and the test API, for the accessibility audit
 * in `make check-studio-browser` (`audit-states.ts`). It can drop, hold or
 * replace the answer to one kind of request, so the pages for an API that is
 * down, slow or failing are the real ones, with no change to the app.
 *
 * For the check scripts only: nothing under `src/` may import it
 * (`api-proxy.test.ts`). It listens on 127.0.0.1 only, forwards only to the
 * test API it was given, which must be on loopback too, and passes headers on
 * as they came. It adds no token or cookie, and logs nothing.
 */
import { createServer, request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { isLoopback } from "./loopback.ts";

/** What to do with a matching request instead of passing it on. */
export type Answer =
  /** Close the connection: the API is down. */
  | { readonly kind: "drop" }
  /** Pass it on only once `until` settles: the API is slow. */
  | { readonly kind: "hold"; readonly until: Promise<void> }
  /** Answer with this problem: the API has failed. */
  | {
      readonly kind: "problem";
      readonly status: number;
      readonly code: string;
    };

/** The requests an answer is for: every one with this method and path, or with any. */
export interface Rule {
  readonly method?: string;
  readonly path?: RegExp;
  readonly answer: Answer;
}

export interface ApiProxy {
  /** Where the team app finds the API: `http://127.0.0.1:<port>`. */
  readonly url: string;
  /** The address it listens on, as the operating system reports it. */
  readonly address: AddressInfo;
  /** How many requests have matched the rule in force. */
  readonly matched: number;
  /** How many requests have been passed on to the API since the last `use`. */
  readonly forwarded: number;
  /** Puts a rule in force in place of the last one, or none. */
  use(rule?: Rule): void;
  close(): Promise<void>;
}

/** The API's problem format, with a made-up request id. */
function problem(status: number, code: string): string {
  return JSON.stringify({
    type: "about:blank",
    title: "Replaced by the check",
    status,
    detail: "Replaced by the check.",
    code,
    request_id: "00000000-0000-4000-8000-00000000c4ec",
    errors: [],
  });
}

async function bodyOf(incoming: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/**
 * Starts the proxy on a free port of 127.0.0.1.
 *
 * @param target - The test API's address, as `startTestStack` gives it.
 * @throws Error if `target` isn't plain http on loopback.
 */
export async function startApiProxy(target: string): Promise<ApiProxy> {
  const api = new URL(target);
  if (api.protocol !== "http:" || !isLoopback(`${api.hostname}:${api.port}`))
    throw new Error("The proxy forwards only to the test API, on 127.0.0.1.");
  let rule: Rule | undefined;
  let matched = 0;
  let forwarded = 0;

  const forward = (
    incoming: IncomingMessage,
    outgoing: ServerResponse,
    body: Buffer,
    path: string,
  ): void => {
    const upstream = request(
      {
        host: "127.0.0.1",
        port: api.port,
        method: incoming.method,
        path,
        headers: { ...incoming.headers, host: api.host },
      },
      (answer) => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(outgoing);
      },
    );
    upstream.on("error", () => outgoing.destroy());
    upstream.end(body);
  };

  const serve = async (
    incoming: IncomingMessage,
    outgoing: ServerResponse,
  ): Promise<void> => {
    const path = incoming.url ?? "/";
    // An absolute address names a host of its own: never followed.
    if (!path.startsWith("/")) {
      outgoing.writeHead(400).end();
      return;
    }
    const body = await bodyOf(incoming);
    const applies = ({ method, path: its }: Rule): boolean =>
      (method === undefined || method === incoming.method) &&
      (its === undefined || its.test(path));
    const now = rule !== undefined && applies(rule) ? rule.answer : undefined;
    if (now !== undefined) matched += 1;
    if (now?.kind === "drop") {
      incoming.socket.destroy();
      return;
    }
    if (now?.kind === "problem") {
      outgoing.writeHead(now.status, {
        "content-type": "application/problem+json",
      });
      outgoing.end(problem(now.status, now.code));
      return;
    }
    if (now?.kind === "hold") await now.until;
    forwarded += 1;
    forward(incoming, outgoing, body, path);
  };

  const server = createServer((incoming, outgoing) => {
    serve(incoming, outgoing).catch(() => outgoing.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    address,
    get matched() {
      return matched;
    },
    get forwarded() {
      return forwarded;
    },
    use(next) {
      rule = next;
      matched = 0;
      forwarded = 0;
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      });
    },
  };
}
