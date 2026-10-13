import { describe, expect, it } from "vitest";
import { identityFromExternal, identityFromManusUser } from "./_core/identity";

describe("provider-neutral auth identity", () => {
  it("maps the current Manus user into the canonical app identity", () => {
    const identity = identityFromManusUser({
      id: 42,
      openId: "manus-user-42",
      tenantId: null,
      name: "Anna",
      email: "anna@example.is",
      loginMethod: "google",
      role: "user",
      createdAt: new Date(0),
      updatedAt: new Date(0),
      lastSignedIn: new Date(0),
    });

    expect(identity).toEqual({
      userId: 42,
      subject: "manus-user-42",
      provider: "manus",
      email: "anna@example.is",
      name: "Anna",
    });
  });

  it("can normalize a future Neon identity without changing app authorization shape", () => {
    expect(identityFromExternal(7, {
      provider: "neon",
      subject: "neon-user-7",
      email: "notandi@example.is",
      name: "Notandi",
    })).toEqual({
      userId: 7,
      provider: "neon",
      subject: "neon-user-7",
      email: "notandi@example.is",
      name: "Notandi",
    });
  });
});
