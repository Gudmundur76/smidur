import { describe, expect, it } from "vitest";
import { PROMPT_MAX_LENGTH, composeChangePrompt, isApprovalOnly } from "../shared/changeRequest";

describe("change requests in the preview editor", () => {
  it("recognises short approvals, including the reported typo", () => {
    expect(isApprovalOnly("Ánægður með tillõgu")).toBe(true);
    expect(isApprovalOnly("ánægð með tillöguna!")).toBe(true);
    expect(isApprovalOnly("ok")).toBe(true);
    expect(isApprovalOnly("Já, lítur vel út")).toBe(true);
  });

  it("lets real change requests through", () => {
    expect(isApprovalOnly("Bættu við verðskrá og dökkara þema")).toBe(false);
    expect(isApprovalOnly("Gott væri að bæta við bloggi með fréttum af verkefnum")).toBe(false);
    expect(isApprovalOnly("")).toBe(false);
  });

  it("keeps the original idea and appends the change", () => {
    expect(composeChangePrompt("Vefsíða fyrir arkitektastofu", "Bættu við verðskrá")).toBe("Vefsíða fyrir arkitektastofu\n\nBreyting: Bættu við verðskrá");
  });

  it("trims the idea, never the change, to stay within the prompt limit", () => {
    const result = composeChangePrompt("x".repeat(3000), "Bættu við verðskrá");
    expect(result.length).toBeLessThanOrEqual(PROMPT_MAX_LENGTH);
    expect(result.endsWith("Breyting: Bættu við verðskrá")).toBe(true);
  });
});
