import { describe, expect, it } from "vitest";

import type { Draft, DraftItem } from "./draft.ts";
import { formFor, openDraft, readPost, siteToSave } from "./editor.ts";
import type { Post } from "./editor.ts";
import { fieldId } from "./paths.ts";
import { valueAt } from "./read.ts";
import type { Json, JsonObject } from "./schema.ts";
import { dom, html, part, post, site } from "./testing.tsx";

const FULL = "examples/full.json";
const REVIEWS = "pages[0].sections[4].items";
const FAQ_ANSWER = "pages[1].sections[3].items[1].answer";

/** A post's draft, after a save. */
function saved(result: Post): Draft {
  if (result.kind !== "save")
    throw new Error(`expected a save, got ${result.kind}`);
  return result.draft;
}

function errorsOf(result: Post): Record<string, string> {
  return result.kind === "unknown" ? {} : Object.fromEntries(result.errors);
}

/** Saves a part with `fill` typed over the form, and the site file it gives. */
function edit(
  siteFile: JsonObject,
  key: string,
  fill: Readonly<Record<string, string>>,
  draft?: Draft,
): { readonly result: Post; readonly site: JsonObject } {
  const which = part(siteFile, key);
  const result = readPost(
    which,
    siteFile,
    post(html(siteFile, which, draft), fill),
    "save",
  );
  return {
    result,
    site:
      result.kind === "save"
        ? siteToSave(siteFile, which, result.draft)
        : siteFile,
  };
}

describe("a placeholder", () => {
  it("is shown as still to fill in, with its note", () => {
    const full = site(FULL);
    const document = dom(html(full, part(full, "page:contact")));

    const note = document.querySelector<HTMLInputElement>(
      `[name="${FAQ_ANSWER}~placeholder"]`,
    );
    const box = note?.closest("fieldset");
    expect(note?.value).toBe("Owner to confirm years in business");
    expect(box?.textContent).toContain("Still to fill in");
    expect(
      document.querySelector<HTMLTextAreaElement>(`[name="${FAQ_ANSWER}"]`)
        ?.value,
    ).toBe("");
  });

  it("stays as it was when nothing is typed", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "page:contact", {});

    expect(valueAt(after, FAQ_ANSWER)).toEqual({
      placeholder: true,
      note: "Owner to confirm years in business",
    });
  });

  it("becomes the value the team types", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "page:contact", {
      [FAQ_ANSWER]: "Since 2019.",
    });

    expect(valueAt(after, FAQ_ANSWER)).toBe("Since 2019.");
  });

  it("keeps an edited note", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "page:contact", {
      [`${FAQ_ANSWER}~placeholder`]: "Ask the owner on Friday",
    });

    expect(valueAt(after, FAQ_ANSWER)).toEqual({
      placeholder: true,
      note: "Ask the owner on Friday",
    });
  });

  it("needs a note", () => {
    const full = site(FULL);

    const { result } = edit(full, "page:contact", {
      [`${FAQ_ANSWER}~placeholder`]: "",
    });

    expect(errorsOf(result)).toEqual({
      [FAQ_ANSWER]: "Say what is still needed, and from whom.",
    });
  });

  it("is made only by ticking the box, with a note", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "business", {
      "business.tagline~mark": "on",
      "business.tagline~note": "Owner to choose a tagline",
    });

    expect(valueAt(after, "business.tagline")).toEqual({
      placeholder: true,
      note: "Owner to choose a tagline",
    });
  });

  it("is never made from a required field left empty", () => {
    const full = site(FULL);

    const { result } = edit(full, "business", { "business.tagline": "" });

    expect(errorsOf(result)).toEqual({
      "business.tagline": "Fill this in, or mark it as still to fill in.",
    });
    expect(
      valueAt(
        siteToSave(full, part(full, "business"), saved(result)),
        "business.tagline",
      ),
    ).toBe("");
  });

  it("isn't offered where the schema allows none", () => {
    const full = site(FULL);
    const document = dom(html(full, part(full, "business")));

    expect(document.querySelector('[name="business.name~mark"]')).toBeNull();
    expect(
      document.querySelector('[name="business.tagline~mark"]'),
    ).not.toBeNull();
  });

  it("isn't added to a new item", () => {
    const full = site(FULL);
    const page = part(full, "page:contact");
    const added = readPost(
      page,
      full,
      post(html(full, page)),
      "add:pages[1].sections[3].items",
    );
    if (added.kind !== "changed") throw new Error(added.kind);
    const document = dom(html(full, page, added.draft));

    expect(
      document.querySelector('[name="pages[1].sections[3].items[2].question"]'),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '[name="pages[1].sections[3].items[2].question~placeholder"]',
      ),
    ).toBeNull();
  });
});

describe("an optional field", () => {
  it("cleared is null", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "business", {
      "business.maps_url": "",
      "business.social.yelp": "",
    });

    expect(valueAt(after, "business.maps_url")).toBeNull();
    expect(valueAt(after, "business.social.yelp")).toBeNull();
  });

  it("left empty stays absent", () => {
    const minimal = site("examples/minimal.json");

    const { site: after } = edit(minimal, "business", {});

    expect(valueAt(minimal, "business.social")).toBeUndefined();
    expect(valueAt(after, "business.social")).toBeUndefined();
  });

  it("over its length is cut, and refused", () => {
    const full = site(FULL);

    const { result } = edit(full, "business", {
      "business.trade": "x".repeat(61),
    });

    expect(errorsOf(result)).toEqual({
      "business.trade": "Keep this to 60 characters.",
    });
  });
});

describe("text", () => {
  it("keeps its paragraphs, posted with a browser's line breaks", () => {
    const full = site(FULL);
    const body = "First paragraph.\n\nSecond paragraph.";

    const { site: after } = edit(full, "page:", {
      "pages[0].sections[3].body": body,
    });

    expect(valueAt(after, "pages[0].sections[3].body")).toBe(body);
  });

  it("takes a phone number as typed, written as the API wants it", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "business", {
      "business.phone": "(555) 555-0199",
    });

    expect(valueAt(after, "business.phone")).toBe("+15555550199");
  });
});

describe("a choice", () => {
  it("must be one of the options", () => {
    const full = site(FULL);

    const { result } = edit(full, "business", {
      "business.kind": "constructor",
    });

    expect(errorsOf(result)).toEqual({
      "business.kind": "Choose one of the options.",
    });
  });

  it("of a photo must name one of the site's media", () => {
    const full = site(FULL);

    const { result } = edit(full, "page:", {
      "pages[0].sections[3].image_id": "__proto__",
    });

    expect(errorsOf(result)).toEqual({
      "pages[0].sections[3].image_id": "Choose one of the photos or videos.",
    });
  });
});

describe("a saved review", () => {
  const first = `${REVIEWS}[0]`;

  it("is shown, not offered for editing", () => {
    const full = site(FULL);
    const document = dom(html(full, part(full, "page:")));

    expect(document.querySelector(`[name="${first}.text"]`)).toBeNull();
    expect(
      document.getElementById(fieldId(`${first}.text`))?.textContent,
    ).toContain(valueAt(full, `${first}.text`) as string);
  });

  it("can't be changed by a post", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "page:", {
      [`${first}.text`]: "Words they never wrote.",
      [`${first}.reviewer_name`]: "Someone else",
      [`${first}.rating`]: "1",
    });

    expect(valueAt(after, first)).toEqual(valueAt(full, first));
  });

  it("can be claimed only once, so a post can't copy it", () => {
    const full = site(FULL);
    const reviews = valueAt(full, REVIEWS) as readonly Json[];

    const { result } = edit(full, "page:", { [`${REVIEWS}[1]~from`]: "0" });

    expect(errorsOf(result)).toEqual({
      [`${REVIEWS}[1].reviewer_name`]: "Fill this in.",
      [`${REVIEWS}[1].text`]: "Fill this in.",
      [`${REVIEWS}[1].source`]: "Choose one.",
    });
    expect(reviews.length).toBe(2);
  });

  it("can be removed", () => {
    const full = site(FULL);
    const page = part(full, "page:");

    const removed = readPost(
      page,
      full,
      post(html(full, page)),
      `remove:${first}`,
    );
    if (removed.kind !== "changed") throw new Error(removed.kind);
    const result = readPost(
      page,
      full,
      post(html(full, page, removed.draft)),
      "save",
    );

    expect(valueAt(siteToSave(full, page, saved(result)), REVIEWS)).toEqual([
      (valueAt(full, REVIEWS) as readonly Json[])[1],
    ]);
  });

  it("can be moved, unchanged", () => {
    const full = site(FULL);
    const page = part(full, "page:");
    const reviews = valueAt(full, REVIEWS) as readonly Json[];

    const moved = readPost(page, full, post(html(full, page)), `down:${first}`);
    if (moved.kind !== "changed") throw new Error(moved.kind);
    const result = readPost(
      page,
      full,
      post(html(full, page, moved.draft)),
      "save",
    );

    expect(valueAt(siteToSave(full, page, saved(result)), REVIEWS)).toEqual([
      reviews[1],
      reviews[0],
    ]);
  });
});

describe("a new review", () => {
  function added(): { readonly full: JsonObject; readonly draft: Draft } {
    const full = site(FULL);
    const page = part(full, "page:");
    const result = readPost(
      page,
      full,
      post(html(full, page)),
      `add:${REVIEWS}`,
    );
    if (result.kind !== "changed") throw new Error(result.kind);
    return { full, draft: result.draft };
  }

  it("starts empty, with no source chosen", () => {
    const { full, draft } = added();
    const document = dom(html(full, part(full, "page:"), draft));

    expect(
      document.querySelector<HTMLTextAreaElement>(`[name="${REVIEWS}[2].text"]`)
        ?.value,
    ).toBe("");
    expect(
      document.querySelector<HTMLSelectElement>(`[name="${REVIEWS}[2].source"]`)
        ?.value,
    ).toBe("");
  });

  it("needs the reviewer, the words and where it was published", () => {
    const { full, draft } = added();

    const { result } = edit(full, "page:", {}, draft);

    expect(errorsOf(result)).toEqual({
      [`${REVIEWS}[2].reviewer_name`]: "Fill this in.",
      [`${REVIEWS}[2].text`]: "Fill this in.",
      [`${REVIEWS}[2].source`]: "Choose one.",
    });
  });

  it("is saved as typed, with its named source", () => {
    const { full, draft } = added();

    const { result, site: after } = edit(
      full,
      "page:",
      {
        [`${REVIEWS}[2].reviewer_name`]: "Robin Example",
        [`${REVIEWS}[2].text`]: "A fictional review.",
        [`${REVIEWS}[2].source`]: "google",
        [`${REVIEWS}[2].rating`]: "5",
      },
      draft,
    );

    expect(errorsOf(result)).toEqual({});
    expect(valueAt(after, `${REVIEWS}[2]`)).toEqual({
      reviewer_name: "Robin Example",
      text: "A fictional review.",
      source: "google",
      rating: 5,
    });
  });

  it("stays editable until it is saved", () => {
    const { full, draft } = added();

    expect(
      dom(html(full, part(full, "page:"), draft)).querySelector(
        `[name="${REVIEWS}[2].text"]`,
      ),
    ).not.toBeNull();
  });
});

describe("the address of a business that only travels", () => {
  /** Copperlark serves on site; give it a saved address, as an old file might. */
  function travelling(): JsonObject {
    const copperlark = site("copperlark-plumbing");
    const business = copperlark.business as JsonObject;
    return {
      ...copperlark,
      business: {
        ...business,
        address: {
          street: "1 Example Way",
          city: "Fictional Falls",
          region: "OR",
          postal_code: "97000",
          country: "US",
        },
      },
    };
  }

  it("isn't offered, and a note says why", () => {
    const copperlark = travelling();
    const document = dom(html(copperlark, part(copperlark, "business")));

    expect(document.querySelector('[name^="business.address"]')).toBeNull();
    expect(
      document.getElementById(fieldId("business.address"))?.textContent,
    ).toContain("No address: the business goes to its customers");
  });

  it("is kept as it is when the part is saved", () => {
    const copperlark = travelling();

    const { site: after } = edit(copperlark, "business", {
      "business.tagline": "New words.",
    });

    expect(valueAt(after, "business.address")).toEqual(
      valueAt(copperlark, "business.address"),
    );
  });

  it("stays out of a post that tries to change it", () => {
    const copperlark = travelling();

    const { site: after } = edit(copperlark, "business", {
      "business.address.street": "2 Other Road",
    });

    expect(valueAt(after, "business.address.street")).toBe("1 Example Way");
  });

  it("is offered once the business serves customers at its own place", () => {
    const copperlark = site("copperlark-plumbing");

    const changed = edit(copperlark, "business", { "business.serves": "both" });
    const document = dom(html(changed.site, part(changed.site, "business")));

    expect(errorsOf(changed.result)).toEqual({});
    expect(valueAt(changed.site, "business.serves")).toBe("both");
    expect(
      document.querySelector('[name="business.address.street"]'),
    ).not.toBeNull();
  });

  it("is then added in a save of its own", () => {
    const copperlark = edit(site("copperlark-plumbing"), "business", {
      "business.serves": "both",
    }).site;

    const { result, site: after } = edit(copperlark, "business", {
      "business.address.street": "1 Example Way",
      "business.address.city": "Fictional Falls",
      "business.address.region": "OR",
      "business.address.postal_code": "97000",
      "business.address.country": "US",
    });

    expect(errorsOf(result)).toEqual({});
    expect(valueAt(after, "business.address")).toEqual({
      street: "1 Example Way",
      city: "Fictional Falls",
      region: "OR",
      postal_code: "97000",
      country: "US",
    });
  });

  it("is offered while a refused save has changed where it serves", () => {
    const copperlark = site("copperlark-plumbing");
    const which = part(copperlark, "business");
    const result = readPost(
      which,
      copperlark,
      post(html(copperlark, which), {
        "business.serves": "at_location",
        "business.tagline": "",
      }),
      "save",
    );

    const document = dom(html(copperlark, which, saved(result)));

    expect(
      document.querySelector('[name="business.address.street"]'),
    ).not.toBeNull();
  });
});

describe("a list", () => {
  const ITEMS = "pages[1].sections[3].items";

  function draftOf(
    siteFile: JsonObject,
    key: string,
    intent: string,
    draft?: Draft,
  ): Draft {
    const which = part(siteFile, key);
    const result = readPost(
      which,
      siteFile,
      post(html(siteFile, which, draft)),
      intent,
    );
    if (result.kind !== "changed") throw new Error(result.kind);
    return result.draft;
  }

  it("keeps what was typed when an item is added", () => {
    const full = site(FULL);
    const which = part(full, "page:contact");

    const result = readPost(
      which,
      full,
      post(html(full, which), {
        [`${ITEMS}[0].question`]: "Typed, not saved?",
      }),
      `add:${ITEMS}`,
    );

    expect(result.kind).toBe("changed");
    const document = dom(
      html(full, which, result.kind === "changed" ? result.draft : undefined),
    );
    expect(
      document.querySelector<HTMLInputElement>(`[name="${ITEMS}[0].question"]`)
        ?.value,
    ).toBe("Typed, not saved?");
  });

  it("says nothing is saved after a change", () => {
    const full = site(FULL);
    const which = part(full, "page:contact");

    const result = readPost(
      which,
      full,
      post(html(full, which)),
      `add:${ITEMS}`,
    );

    expect(result.kind === "changed" ? result.status : "").toBe(
      "Added a new one at the end. Nothing is saved until you press Save.",
    );
  });

  it("keeps its minimum: the last item has no Remove", () => {
    const full = site(FULL);
    const which = part(full, "page:");
    const gallery = "pages[0].sections[5].media_ids";
    const count = (valueAt(full, gallery) as readonly Json[]).length;
    let draft = openDraft(full, which);
    for (let index = count - 1; index > 0; index -= 1) {
      draft = draftOf(
        full,
        "page:",
        `remove:${gallery}[${String(index)}]`,
        draft,
      );
    }

    const result = readPost(
      which,
      full,
      post(html(full, which, draft)),
      `remove:${gallery}[0]`,
    );

    expect(result.kind).toBe("unknown");
    expect(
      dom(html(full, which, draft)).querySelector(
        `[value="remove:${gallery}[0]"]`,
      ),
    ).toBeNull();
  });

  it("of sections can't be added to, removed from or reordered", () => {
    const full = site(FULL);
    const which = part(full, "page:");
    const markup = html(full, which);

    for (const intent of [
      "add:pages[0].sections",
      "remove:pages[0].sections[1]",
      "up:pages[0].sections[1]",
    ]) {
      expect(readPost(which, full, post(markup), intent).kind).toBe("unknown");
      expect(markup).not.toContain(`value="${intent}"`);
    }
  });

  it("refuses an intent outside the part", () => {
    const full = site(FULL);
    const which = part(full, "page:");

    expect(
      readPost(which, full, post(html(full, which)), `add:${ITEMS}`).kind,
    ).toBe("unknown");
    expect(
      readPost(which, full, post(html(full, which)), "add:__proto__").kind,
    ).toBe("unknown");
    expect(
      readPost(which, full, post(html(full, which)), "delete:everything").kind,
    ).toBe("unknown");
  });

  it("reads no more items than it allows", () => {
    const full = site(FULL);

    const { result } = edit(full, "page:", {
      "pages[0].sections[1].items~count": "9999",
    });

    expect(errorsOf(result)).toMatchObject({
      "pages[0].sections[1].items": "Keep this to 6.",
    });
    expect(
      (
        (saved(result) as Readonly<Record<string, Draft>>)
          .sections as readonly DraftItem[]
      ).length,
    ).toBe((valueAt(full, "pages[0].sections") as readonly Json[]).length);
  });
});

describe("a post", () => {
  it("can't set a key the schema doesn't declare", () => {
    const full = site(FULL);

    const { site: after } = edit(full, "business", {
      "business.__proto__.polluted": "yes",
      "business.constructor": "yes",
      "business.extra": "yes",
      "theme.id": "bold",
      "pages[0].slug": "elsewhere",
    });

    expect(after).toEqual(full);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("with an unknown intent is refused", () => {
    const full = site(FULL);
    const which = part(full, "business");

    expect(readPost(which, full, post(html(full, which)), "up:").kind).toBe(
      "unknown",
    );
  });
});

describe("errors from the API", () => {
  it("are placed on their field, or the nearest one shown", () => {
    const full = site(FULL);
    const which = part(full, "page:");

    const { tree, elsewhere } = formFor(
      which,
      full,
      openDraft(full, which),
      new Map(),
      [
        {
          location: "body.site_file.pages[0].sections[0].heading",
          message: "Too long.",
        },
        {
          location: "body.site_file.pages[0].sections[2]",
          message: "Not here.",
        },
        {
          location: "body.site_file.pages[0].sections[0].layout",
          message: "Unknown layout.",
        },
        {
          location: "body.site_file.business.booking_url",
          message: "Needed for booking.",
        },
        { location: "body.site_file", message: "The whole file." },
        { location: "body.note", message: "Too long a note." },
      ],
    );

    expect(elsewhere).toEqual([
      "business.booking_url: Needed for booking.",
      "The whole file.",
      "Too long a note.",
    ]);
    const errors = new Map<string, string>();
    const visit = (control: Json | undefined): void => {
      if (Array.isArray(control)) (control as readonly Json[]).forEach(visit);
      if (
        typeof control !== "object" ||
        control === null ||
        Array.isArray(control)
      )
        return;
      const record = control as JsonObject;
      if (typeof record.error === "string" && typeof record.path === "string") {
        errors.set(record.path, record.error);
      }
      Object.values(record).forEach(visit);
    };
    visit(JSON.parse(JSON.stringify(tree)) as Json);
    expect(Object.fromEntries(errors)).toEqual({
      "pages[0].sections[0].heading": "Too long.",
      "pages[0].sections[2]": "Not here.",
      "pages[0].sections[0]": "Unknown layout.",
    });
  });
});
