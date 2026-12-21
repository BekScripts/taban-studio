import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Problem } from "./problem";

describe("Problem", () => {
  it("says sign-in checks are unavailable, keeps the user signed in, and offers a retry", () => {
    const html = renderToStaticMarkup(
      <Problem
        failure={{ kind: "unavailable", requestId: "abc123" }}
        retry="/clients"
      />,
    );

    expect(html).toContain("We can&#x27;t check your sign-in right now");
    expect(html).toContain("You&#x27;re still signed in");
    expect(html).toContain('role="alert"');
    expect(html).toContain('href="/clients"');
  });

  it("shows the request id of an internal error", () => {
    const html = renderToStaticMarkup(
      <Problem
        failure={{ kind: "internal", requestId: "c71d90ab" }}
        retry="/"
      />,
    );

    expect(html).toContain("Something went wrong on our side");
    expect(html).toContain("<code>c71d90ab</code>");
  });

  it("says when the API can't be reached", () => {
    const html = renderToStaticMarkup(
      <Problem failure={{ kind: "api-unreachable" }} retry="/" />,
    );

    expect(html).toContain("The Taban Studio API isn&#x27;t reachable");
  });

  it("never renders an outside address as the retry link", () => {
    const html = renderToStaticMarkup(
      <Problem
        failure={{ kind: "api-unreachable" }}
        retry="javascript:alert(1)"
      />,
    );

    expect(html).toContain('href="/"');
    expect(html).not.toContain("javascript:");
  });
});
