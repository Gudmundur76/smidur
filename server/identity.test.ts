import { describe, expect, it } from "vitest";
import { identityFromManusUser } from "./_core/identity";

describe("provider-neutral auth identity", () => {
  it("maps the current Manus user into the canonical app identity", () => {
    const identity = identityFromManusUser({
      id: 42,
      openId: "manus-user-42",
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
});
