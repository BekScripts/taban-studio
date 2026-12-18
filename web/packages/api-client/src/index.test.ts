import { describe, expect, it } from "vitest";

import { createApiClient } from "./index";
import type { Problem } from "./index";

const ME = {
  user_id: "6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10",
  email: "member@solise.example",
  role: "member",
};

const PROBLEM: Problem = {
  title: "Unauthorized",
  status: 401,
  code: "auth.token_missing",
  detail: "Sign in to use the API.",
  request_id: "3f9c2b7e8a1d4c60b5e2f71a9d0c4e18",
};

/** A fetch that records each request and answers with the given response. */
function recording(respond: () => Response): {
  fetch: (request: Request) => Promise<Response>;
  seen: Request[];
} {
  const seen: Request[] = [];
  return {
    seen,
    fetch: (request) => {
      seen.push(request);
      return Promise.resolve(respond());
    },
  };
}

function json(body: unknown, status: number, type: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": type },
  });
}

describe("createApiClient", () => {
  it("sends the access token as a bearer token", async () => {
    const { fetch, seen } = recording(() => json(ME, 200, "application/json"));
    const api = createApiClient({
      baseUrl: "http://api.test",
      getAccessToken: () => "token-123",
      fetch,
    });

    const { data } = await api.GET("/v1/me");

    expect(seen[0]?.headers.get("Authorization")).toBe("Bearer token-123");
    expect(seen[0]?.url).toBe("http://api.test/v1/me");
    expect(data?.role).toBe("member");
  });

  it("asks for the token before every request", async () => {
    let calls = 0;
    const { fetch, seen } = recording(() => json(ME, 200, "application/json"));
    const api = createApiClient({
      baseUrl: "http://api.test",
      getAccessToken: () => Promise.resolve(`token-${String(++calls)}`),
      fetch,
    });

    await api.GET("/v1/me");
    await api.GET("/v1/me");

    expect(seen.map((r) => r.headers.get("Authorization"))).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it("sends no Authorization header when nobody is signed in", async () => {
    const { fetch, seen } = recording(() =>
      json(PROBLEM, 401, "application/problem+json"),
    );
    const api = createApiClient({
      baseUrl: "http://api.test",
      getAccessToken: () => undefined,
      fetch,
    });

    const { error } = await api.GET("/v1/me");

    expect(seen[0]?.headers.has("Authorization")).toBe(false);
    expect(error?.code).toBe("auth.token_missing");
  });
});
