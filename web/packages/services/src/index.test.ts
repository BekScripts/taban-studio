import { describe, expect, it } from "vitest";

import { call, createServices, failureOf } from "./index";
import type { Failure, Problem, TokenSource } from "./index";

const ME = {
  user_id: "5b0e3c1d-7a2f-4e8b-9c6d-1f0a2b3c4d5e",
  email: "e2e-member@solise.example",
  role: "member",
};

function problem(code: string, status: number): Problem {
  return {
    title: "Problem",
    status,
    code: code as Problem["code"],
    detail: "A problem.",
    request_id: "3f9c2b7e8a1d4c60b5e2f71a9d0c4e18",
  };
}

function reply(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type":
        status < 400 ? "application/json" : "application/problem+json",
    },
  });
}

/** A fake fetch answering each request in turn, recording what it was sent. */
function api(...answers: (() => Response | Promise<Response>)[]): {
  fetch: (request: Request) => Promise<Response>;
  seen: Request[];
} {
  const seen: Request[] = [];
  return {
    seen,
    fetch: async (request) => {
      seen.push(request);
      const next = answers.shift();
      if (next === undefined) throw new Error("no more answers");
      return next();
    },
  };
}

function tokens(
  token = "token-1",
  refresh?: () => Promise<string | undefined>,
): TokenSource {
  let current: string | undefined = token;
  return {
    token: () => Promise.resolve(current),
    refresh:
      refresh === undefined
        ? undefined
        : async () => {
            current = await refresh();
            return current;
          },
  };
}

describe("failureOf", () => {
  it.each<[string, number, Failure["kind"]]>([
    ["auth.token_expired", 401, "session-expired"],
    ["auth.token_missing", 401, "sign-in"],
    ["auth.token_invalid", 401, "sign-in"],
    ["auth.not_team_member", 403, "not-on-team"],
    ["auth.unavailable", 503, "unavailable"],
    ["internal", 500, "internal"],
    ["request.invalid", 422, "problem"],
    ["request.not_found", 404, "problem"],
  ])("turns %s into %s", (code, status, kind) => {
    expect(failureOf(problem(code, status)).kind).toBe(kind);
  });

  it("keeps the request id of an internal error", () => {
    expect(failureOf(problem("internal", 500))).toEqual({
      kind: "internal",
      requestId: "3f9c2b7e8a1d4c60b5e2f71a9d0c4e18",
    });
  });

  it.each([undefined, "Bad Gateway", { message: "x" }, null])(
    "treats a body that is not a problem (%s) as the API not answering",
    (body) => {
      expect(failureOf(body)).toEqual({ kind: "api-unreachable" });
    },
  );
});

describe("createServices", () => {
  it("returns the signed-in member, sending the token", async () => {
    const { fetch, seen } = api(() => reply(ME, 200));
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    });

    const outcome = await services.getMe();

    expect(outcome).toEqual({ ok: true, data: ME });
    expect(seen[0]?.headers.get("Authorization")).toBe("Bearer token-1");
    expect(seen[0]?.url).toBe("http://api.test/v1/me");
  });

  it("never lets a request be cached", async () => {
    const { fetch, seen } = api(() => reply(ME, 200));

    await createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    }).getMe();

    expect(seen[0]?.cache).toBe("no-store");
  });

  it("gives up at the deadline and reports the API as unreachable", async () => {
    const fetch = (request: Request): Promise<Response> =>
      new Promise((_, reject) => {
        request.signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const services = createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
      deadlineMs: 20,
    });

    const outcome = await services.getMe();

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "api-unreachable" },
    });
  });

  it("reports a refused connection as the API being unreachable", async () => {
    const { fetch } = api(() => Promise.reject(new TypeError("fetch failed")));

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: tokens(),
      fetch,
    }).getMe();

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "api-unreachable" },
    });
  });

  it("builds a separate client per request, so tokens never mix", async () => {
    const { fetch, seen } = api(
      () => reply(ME, 200),
      () => reply(ME, 200),
    );
    const alice = createServices({
      apiUrl: "http://api.test",
      tokens: tokens("alice"),
      fetch,
    });
    const bob = createServices({
      apiUrl: "http://api.test",
      tokens: tokens("bob"),
      fetch,
    });

    await alice.getMe();
    await bob.getMe();

    expect(seen.map((r) => r.headers.get("Authorization"))).toEqual([
      "Bearer alice",
      "Bearer bob",
    ]);
  });
});

describe("call, when the token has expired", () => {
  it("refreshes once and retries once where the session can be saved", async () => {
    let refreshes = 0;
    const { fetch, seen } = api(
      () => reply(problem("auth.token_expired", 401), 401),
      () => reply(ME, 200),
    );
    const source = tokens("old", () =>
      Promise.resolve(`new-${String(++refreshes)}`),
    );

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: source,
      fetch,
    }).getMe();

    expect(outcome.ok).toBe(true);
    expect(refreshes).toBe(1);
    expect(seen.map((r) => r.headers.get("Authorization"))).toEqual([
      "Bearer old",
      "Bearer new-1",
    ]);
  });

  it("does not loop when the retry is refused too", async () => {
    let refreshes = 0;
    const { fetch, seen } = api(
      () => reply(problem("auth.token_expired", 401), 401),
      () => reply(problem("auth.token_expired", 401), 401),
    );
    const source = tokens("old", () =>
      Promise.resolve(`new-${String(++refreshes)}`),
    );

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: source,
      fetch,
    }).getMe();

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "session-expired" },
    });
    expect(refreshes).toBe(1);
    expect(seen).toHaveLength(2);
  });

  it("sends the user to sign in when the refresh fails", async () => {
    const { fetch } = api(() => reply(problem("auth.token_expired", 401), 401));
    const source = tokens("old", () => Promise.reject(new Error("refused")));

    const outcome = await createServices({
      apiUrl: "http://api.test",
      tokens: source,
      fetch,
    }).getMe();

    expect(outcome).toEqual({ ok: false, failure: { kind: "sign-in" } });
  });

  it("hands the expiry back where the session cannot be saved", async () => {
    const outcome = await call(tokens("old"), () =>
      Promise.resolve({
        error: problem("auth.token_expired", 401),
        response: new Response(null, { status: 401 }),
      }),
    );

    expect(outcome).toEqual({
      ok: false,
      failure: { kind: "session-expired" },
    });
  });
});
