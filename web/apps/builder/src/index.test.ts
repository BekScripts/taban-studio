import { describe, expect, it } from "vitest";

import {
  BuildError,
  buildSite,
  IMAGE_WIDTHS,
  validateWithPython,
} from "./index";

describe("@solise/builder", () => {
  it("exports the build, its error and the image widths", () => {
    expect(typeof buildSite).toBe("function");
    expect(typeof validateWithPython).toBe("function");
    expect(new BuildError("stopped").name).toBe("BuildError");
    expect(IMAGE_WIDTHS).toEqual([480, 800, 1200, 1600]);
  });
});
