import { describe, expect, it } from "vitest";

import { readSettings } from "./settings";

const GOOD = {
  SUPABASE_URL: "https://abc.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
  SOLISE_API_URL: "https://api.solise.example/",
  STUDIO_ORIGIN: "https://studio.solise.example",
};

describe("readSettings", () => {
  it("reads every setting, trimming the API URL's trailing slash", () => {
    expect(readSettings(GOOD)).toEqual({
      supabaseUrl: "https://abc.supabase.co",
      supabasePublishableKey: "sb_publishable_example",
      apiUrl: "https://api.solise.example",
      origin: "https://studio.solise.example",
      development: false,
    });
  });

  it("allows http on loopback, for local work", () => {
    const local = readSettings({
      ...GOOD,
      SUPABASE_URL: "http://127.0.0.1:54321",
      SOLISE_API_URL: "http://127.0.0.1:8000",
      STUDIO_ORIGIN: "http://127.0.0.1:3000",
    });

    expect(local.origin).toBe("http://127.0.0.1:3000");
  });

  it("allows a hosted team app to reach its API on loopback", () => {
    const hosted = readSettings({
      ...GOOD,
      SOLISE_API_URL: "http://127.0.0.1:8000",
    });

    expect(hosted.apiUrl).toBe("http://127.0.0.1:8000");
  });

  it("names every missing setting at once, and no value", () => {
    expect(() => readSettings({})).toThrow(
      "SUPABASE_URL is not set; SOLISE_API_URL is not set; STUDIO_ORIGIN is not set; " +
        "SUPABASE_PUBLISHABLE_KEY is not set",
    );
  });

  it.each([
    [
      "SUPABASE_URL",
      "http://abc.supabase.co",
      "must use https unless it is a loopback address",
    ],
    [
      "SUPABASE_URL",
      "http://127.0.0.1:54321",
      "may use plain http only when STUDIO_ORIGIN is a loopback address",
    ],
    ["SUPABASE_URL", "https://abc.supabase.co/auth/v1", "must be a bare URL"],
    [
      "SUPABASE_URL",
      "https://user:pw@abc.supabase.co",
      "must not hold a user name or password",
    ],
    ["STUDIO_ORIGIN", "https://studio.example/app", "must be a bare URL"],
    ["STUDIO_ORIGIN", "ftp://studio.example", "must be an http or https URL"],
    ["SOLISE_API_URL", "not a url", "is not a URL"],
  ])("refuses %s=%s", (name, value, complaint) => {
    let thrown = "";
    try {
      readSettings({ ...GOOD, [name]: value });
    } catch (error) {
      thrown = String(error);
    }

    expect(thrown).toContain(`${name} ${complaint}`);
    expect(thrown).not.toContain(value);
  });
});
