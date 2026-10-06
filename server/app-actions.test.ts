import { describe, expect, it } from "vitest";
import { resolveAppAction } from "@shared/appActions";
import type { AppAction, AppPage } from "@shared/appSpec";

const pages: AppPage[] = [
  { id: "overview", title: "Yfirlit", layout: "dashboard", sections: [] },
  { id: "sessions", title: "Tímar", layout: "table", entityId: "booking", sections: [] },
  { id: "customers", title: "Viðskiptavinir", layout: "table", entityId: "customer", sections: [] },
] as unknown as AppPage[];

const action = (partial: Partial<AppAction>): AppAction => ({ id: "a1", label: "Aðgerð", kind: "custom", ...partial }) as AppAction;
const ctx = { canViewSuggestion: true, readOnly: false };

describe("resolveAppAction", () => {
  it("opnar AI-tillöguna fyrir „Skoða tillögu“ (verkefni 6 villan)", () => {
    expect(resolveAppAction(action({ label: "Skoða tillögu", pageId: "overview" }), pages, "overview", ctx)).toEqual({ type: "viewSuggestion" });
  });

  it("opnar nýskráningarform á réttri entity-síðu fyrir create-aðgerð", () => {
    expect(resolveAppAction(action({ kind: "create", label: "Nýr tími", entityId: "booking" }), pages, "overview", ctx))
      .toEqual({ type: "openCreate", pageId: "sessions", entityId: "booking" });
  });

  it("lætur custom-aðgerð með entity (t.d. „Bóka“) stofna færslu", () => {
    expect(resolveAppAction(action({ label: "Bóka", entityId: "booking" }), pages, "overview", ctx))
      .toEqual({ type: "openCreate", pageId: "sessions", entityId: "booking" });
  });

  it("flakkar aðeins á entity-síðu í public read-only ham", () => {
    expect(resolveAppAction(action({ kind: "create", label: "Nýr tími", entityId: "booking" }), pages, "overview", { ...ctx, readOnly: true }))
      .toEqual({ type: "navigate", pageId: "sessions" });
  });

  it("flakkar á síðu fyrir navigate-, update- og delete-aðgerðir", () => {
    expect(resolveAppAction(action({ kind: "navigate", pageId: "customers" }), pages, "overview", ctx)).toEqual({ type: "navigate", pageId: "customers" });
    expect(resolveAppAction(action({ kind: "update", entityId: "customer" }), pages, "overview", ctx)).toEqual({ type: "navigate", pageId: "customers" });
    expect(resolveAppAction(action({ kind: "delete", entityId: "booking" }), pages, "overview", ctx)).toEqual({ type: "navigate", pageId: "sessions" });
  });

  it("skilar describe í stað þöguls hnapps þegar aðgerð hefur ekkert markmið", () => {
    expect(resolveAppAction(action({ label: "Senda fréttabréf", pageId: "overview" }), pages, "overview", ctx))
      .toEqual({ type: "describe", label: "Senda fréttabréf" });
  });

  it("vísar ekki á tillögu þegar engin tillaga er tiltæk", () => {
    expect(resolveAppAction(action({ label: "Skoða tillögu" }), pages, "overview", { ...ctx, canViewSuggestion: false }))
      .toEqual({ type: "describe", label: "Skoða tillögu" });
  });
});
