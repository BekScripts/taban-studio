/**
 * The little of jsdom the tests use, to run axe-core on server-rendered HTML.
 * jsdom is a workspace dev dependency without its own type declarations.
 */
declare module "jsdom" {
  export class JSDOM {
    constructor(
      html: string,
      options?: { readonly runScripts?: "outside-only" },
    );
    readonly window: Window &
      typeof globalThis & { eval(code: string): unknown };
  }
}
