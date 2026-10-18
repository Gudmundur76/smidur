import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { WHOP_PACKS, parseWhopView } from "@shared/whop";

type State =
  | { status: "loading" }
  | { status: "ready"; name: string; balance: number }
  | { status: "error"; message: string };

/**
 * Whop iframe shell (Phase 121). Experience, Dashboard and Discover views all land here for now;
 * the game and Studio UI are wired in the next phases. English only: gamers expect English UI.
 */
export default function WhopApp() {
  const [path] = useLocation();
  const view = parseWhopView(path);
  const [state, setState] = useState<State>({ status: "loading" });
  const [buying, setBuying] = useState<string | null>(null);
  const [buyError, setBuyError] = useState("");
  async function buy(packId: string) {
    setBuying(packId); setBuyError("");
    try {
      const r = await fetch("/api/whop/checkout", { method: "POST", headers: { "content-type": "application/json" }, credentials: "include", body: JSON.stringify({ packId }) });
      const body = await r.json().catch(() => ({}));
      if (r.ok && body.url) window.open(body.url, "_blank", "noopener");
      else setBuyError(body.error ?? "Could not open checkout.");
    } catch { setBuyError("Could not reach Amplify."); }
    setBuying(null);
  }
  useEffect(() => {
    if (view?.kind === "discover") return;
    let cancelled = false;
    fetch("/api/whop/session", { method: "POST", headers: { "content-type": "application/json" }, credentials: "include", body: JSON.stringify({ path }) })
      .then(async r => {
        const body = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.ok && body.ok) setState({ status: "ready", name: body.user?.name ?? "Player", balance: body.balance ?? 0 });
        else setState({ status: "error", message: body.error ?? "Could not sign in." });
      })
      .catch(() => !cancelled && setState({ status: "error", message: "Could not reach Amplify." }));
    return () => { cancelled = true; };
  }, [path, view?.kind]);

  return (
    <main style={{ minHeight: "100vh", background: "#0b0f0c", color: "#E8E1D1", display: "grid", placeItems: "center", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <section style={{ maxWidth: 520, textAlign: "center" }}>
        <h1 style={{ fontFamily: "Georgia, serif", color: "#C9A24B", fontSize: 34, margin: 0 }}>Amplify Game Studio</h1>
        <p style={{ opacity: 0.8 }}>Describe a 2D game, play it, share it. Built for communities.</p>
        {view?.kind === "discover" && <p>Add Amplify to your whop to give your members a game studio.</p>}
        {view && view.kind !== "discover" && state.status === "loading" && <p>Signing you in...</p>}
        {state.status === "ready" && (
          <p data-testid="whop-ready">Signed in as {state.name}. Build credits: {state.balance}.</p>
        )}
        {state.status === "ready" && (
          <div style={{ display: "grid", gap: 10, marginTop: 18 }}>
            {WHOP_PACKS.map(pack => (
              <button key={pack.id} data-testid={`whop-buy-${pack.id}`} disabled={buying !== null} onClick={() => buy(pack.id)}
                style={{ background: "#C9A24B", color: "#0b0f0c", border: 0, borderRadius: 8, padding: "12px 16px", fontWeight: 700, cursor: "pointer" }}>
                {pack.title}: {pack.credits} credits, ${(pack.priceCents / 100).toFixed(2)}{buying === pack.id ? "..." : ""}
              </button>
            ))}
            {buyError && <p role="alert">{buyError}</p>}
            <small style={{ opacity: 0.7 }}>Credits are stored credit that stays on your balance until spent. Unused credits can be refunded within 14 days.</small>
          </div>
        )}
        {state.status === "error" && <p role="alert">{state.message}</p>}
      </section>
    </main>
  );
}
