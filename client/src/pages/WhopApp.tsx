import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { parseWhopView } from "@shared/whop";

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
        {state.status === "error" && <p role="alert">{state.message}</p>}
      </section>
    </main>
  );
}
