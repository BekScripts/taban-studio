# @taban/headless-chrome

Drives the Chrome already on the machine, headless, over the DevTools
protocol, for the checks that need a real layout engine: `make check-reflow`
(the builder) and `make check-studio-browser` (the team app). Nothing is
installed: no Puppeteer, no Playwright, no browser download.

```ts
import {
  Tab,
  closeChrome,
  findChrome,
  launchChrome,
} from "@taban/headless-chrome";

const chrome = findChrome(); // or pass a path
const browser = await launchChrome(chrome, 9347);
const tab = await Tab.open(9347);
await tab.navigate("http://127.0.0.1:3000/login");
const title = await tab.evaluate("document.title");
tab.close();
await closeChrome(browser);
```

`closeChrome` waits for the Chrome it was given to exit, kills it if it is
still running after 5 seconds, and only then deletes its throwaway profile.
Chrome's background networking and component updater are turned off.

A check that needs its own measurements subclasses `Tab`, as the builder's
`ReflowTab` does.

**Does not:** install a browser, run in `make check` (Vitest has no layout
engine), or wrap more of the protocol than the checks use; call `send` for
anything else.
