import { describe, expect, it } from "vitest";

import { clientErrorsFrom, readClientForm } from "./client-form";

function form(fields: Readonly<Record<string, string>>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const FILLED = {
  name: " Fernbrook Gutters ",
  business_kind: "home_services",
  contact_name: "",
  email: "",
  phone: "(555) 555-0123",
  notes: "",
  status: "active",
};

describe("readClientForm", () => {
  it("reads a filled form into a client, empty optional fields as null", () => {
    const read = readClientForm(form(FILLED));

    expect(read).toEqual({
      ok: true,
      values: { ...FILLED, name: "Fernbrook Gutters", phone: "+15555550123" },
      client: {
        name: "Fernbrook Gutters",
        business_kind: "home_services",
        contact_name: null,
        email: null,
        phone: "+15555550123",
        notes: null,
        status: "active",
      },
    });
  });

  it("names every field at fault and keeps what was typed", () => {
    const read = readClientForm(
      form({
        ...FILLED,
        name: "",
        business_kind: "constructor",
        email: "rowan at fernbrook",
        phone: "555-0123",
        status: "archived",
      }),
    );

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(Object.keys(read.state.errors).sort()).toEqual([
      "business_kind",
      "email",
      "name",
      "phone",
      "status",
    ]);
    expect(read.state.values.email).toBe("rowan at fernbrook");
  });

  it("refuses a field over its limit without keeping it whole", () => {
    const read = readClientForm(form({ ...FILLED, notes: "x".repeat(10_001) }));

    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.state.errors.notes).toBeDefined();
    expect(read.state.values.notes).toHaveLength(10_000);
  });
});

describe("clientErrorsFrom", () => {
  it("maps the API's locations to the form's fields, with the form's words", () => {
    const errors = clientErrorsFrom([
      { location: "body.email", code: "value_error", message: "not valid" },
      { location: "body.unknown", code: "extra", message: "no" },
    ]);

    expect(Object.keys(errors)).toEqual(["email"]);
    expect(errors.email).toMatch(/email address/);
  });
});
