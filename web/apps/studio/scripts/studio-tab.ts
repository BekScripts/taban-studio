/**
 * The browser tab the team app's checks drive (`check-browser.ts`): key
 * presses, window sizes and waiting, on top of `@taban/headless-chrome`.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { Tab } from "@taban/headless-chrome";

/** A tab that can wait for navigations it didn't start itself, such as a form submit. */
export class StudioTab extends Tab {
  /** The next load event, or an error after 15 seconds, so a failed step can't hang the run. */
  nextLoad(): Promise<void> {
    let stop: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      stop = this.on("Page.loadEventFired", (_params, sessionId) => {
        // The preview frame's own load, which can come just before the page's:
        // taking it for the page's would leave the next wait a page behind.
        if (sessionId !== undefined) return;
        stop();
        resolve();
      });
    });
    const timeout = sleep(15_000).then(() => {
      stop();
      throw new Error("the page did not load within 15 seconds");
    });
    return Promise.race([loaded, timeout]);
  }

  /** Opens an address and waits for the page's own load, not its frame's. */
  override async navigate(url: string): Promise<void> {
    await Promise.all([this.nextLoad(), this.send("Page.navigate", { url })]);
  }

  /** Presses a key, with Shift held when `back`: Shift+Tab goes backwards. */
  async press(key: "Tab" | "Enter", back = false): Promise<void> {
    const code = key === "Tab" ? 9 : 13;
    const text = key === "Enter" ? "\r" : "";
    const modifiers = back ? 8 : 0;
    await this.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code: key,
      windowsVirtualKeyCode: code,
      modifiers,
      text,
    });
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: key,
      windowsVirtualKeyCode: code,
      modifiers,
    });
  }

  async type(text: string): Promise<void> {
    await this.send("Input.insertText", { text });
  }

  /** Types a letter as a key press: a focused select picks its first match. */
  async letter(letter: string): Promise<void> {
    const key = {
      key: letter,
      code: `Key${letter.toUpperCase()}`,
      windowsVirtualKeyCode: letter.toUpperCase().charCodeAt(0),
    };
    await this.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      ...key,
      text: letter,
    });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  }

  /**
   * Tabs until the element matching `selector` has focus, by keyboard alone,
   * giving up after `limit` presses.
   */
  async tabTo(selector: string, limit = 20): Promise<boolean> {
    for (let presses = 0; presses < limit; presses++) {
      await this.press("Tab");
      const focused = await this.evaluate(
        `document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`,
      );
      if (focused === true) return true;
    }
    return false;
  }

  async text(expression: string): Promise<string> {
    return String(await this.evaluate(expression));
  }

  async width(width: number): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: width < 768,
    });
  }

  /**
   * A desktop window of this size. At `scale` 2, half the size is what 200%
   * zoom gives: a 1280 by 800 window lays its page out in 640 by 400.
   */
  async size(width: number, height = 800, scale = 1): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: scale,
      mobile: false,
    });
  }

  /** Turns JavaScript on or off for the pages opened next. */
  async scripts(on: boolean): Promise<void> {
    await this.send("Emulation.setScriptExecutionDisabled", { value: !on });
  }

  /** Waits until `expression` is true in a loaded page, for up to 15 seconds. */
  async until(expression: string): Promise<boolean> {
    for (let tries = 0; tries < 150; tries++) {
      const there = await this.evaluate(
        `document.readyState === "complete" && (${expression})`,
      ).catch(() => false);
      if (there === true) return true;
      await sleep(100);
    }
    return false;
  }

  /** A page expression that gives a list of what is wrong, as strings. */
  async list(expression: string): Promise<string[]> {
    const found = await this.evaluate(expression);
    return Array.isArray(found) ? found.map(String) : ["not measured"];
  }
}

/**
 * Runs `steps`, giving up after `seconds`: a page that hangs then fails one
 * check, and never the whole run.
 */
export function within<T>(seconds: number, steps: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`not finished after ${String(seconds)} seconds`));
    }, seconds * 1_000);
  });
  return Promise.race([steps, limit]).finally(() => {
    clearTimeout(timer);
  });
}
