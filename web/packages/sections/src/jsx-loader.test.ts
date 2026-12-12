import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const block = new URL("./blocks/visually-hidden.tsx", import.meta.url).href;

describe("scripts/jsx-loader.ts", () => {
  it("lets Node import a .tsx component", () => {
    const script = `
      import { createElement } from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { VisuallyHidden } from ${JSON.stringify(block)};
      console.log(renderToStaticMarkup(createElement(VisuallyHidden, null, "Menu")));
    `;

    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "./scripts/jsx-loader.ts",
        "--input-type=module",
        "-e",
        script,
      ],
      { cwd: packageDir, encoding: "utf8" },
    );

    expect(run.stderr).toBe("");
    expect(run.stdout.trim()).toBe('<span class="sr-only">Menu</span>');
  });
});
