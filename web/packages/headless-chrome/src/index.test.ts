import { describe, expect, it } from "vitest";

import { CHROME_CANDIDATES, Tab, findChrome } from "./index";

describe("findChrome", () => {
  it("takes the first candidate that exists", () => {
    const second = CHROME_CANDIDATES[1] ?? "";

    expect(findChrome(undefined, (path) => path === second)).toBe(second);
  });

  it("takes a given path only if it exists", () => {
    expect(findChrome("/opt/chrome", () => true)).toBe("/opt/chrome");
    expect(findChrome("/opt/chrome", () => false)).toBeUndefined();
  });

  it("answers undefined when no Chrome is installed", () => {
    expect(findChrome(undefined, () => false)).toBeUndefined();
  });
});

describe("Tab", () => {
  it("can be subclassed, keeping open() typed to the subclass", () => {
    class Measuring extends Tab {
      measure(): string {
        return "measured";
      }
    }
    const open: (port: number) => Promise<Measuring> = (port) =>
      Measuring.open(port);

    expect(typeof open).toBe("function");
  });
});
