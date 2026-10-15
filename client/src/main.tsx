import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from "@shared/const";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { toast } from "sonner";
import App from "./App";
import { startLogin } from "./const";
import { authHeaders } from "./lib/authHeaders";
import { canonicalUrlFor } from "@shared/canonicalHost";
import "./index.css";

/**
 * Phase 65 — after a deploy, an open tab may request hashed chunks that no longer exist,
 * which surfaces as an "Uncaught error" from Vite/React. Reload once to fetch the new build.
 */
const CHUNK_RELOAD_KEY = "amplify:chunk-reload";
function reloadForStaleChunk() {
  const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
  if (Date.now() - last < 30_000) return false;
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  window.location.reload();
  return true;
}
window.addEventListener("vite:preloadError", event => {
  if (reloadForStaleChunk()) event.preventDefault();
});
window.addEventListener("unhandledrejection", event => {
  const message = String((event.reason as Error | undefined)?.message ?? event.reason ?? "");
  if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message)) {
    if (reloadForStaleChunk()) event.preventDefault();
  }
});

const queryClient = new QueryClient();

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.data?.code === "UNAUTHORIZED" || error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;
  // Phase 108: Telegram pages (studio/player) sign in with Telegram, never the web login.
  if (window.location.pathname.startsWith("/tg/")) return;

  startLogin(`${window.location.pathname}${window.location.search}`);
};

// Any paid action (build, version, visual) that fails for lack of credits
// offers a direct path to buy more, without each screen wiring its own link.
// The server marks shortfalls explicitly (data.creditShortfall); other errors that merely
// mention "inneign" (e.g. "Inneignin var endurgreidd") must never trigger this toast.
const offerCreditPurchaseIfShort = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  const shortfall = (error.data as { creditShortfall?: { cost: number; canGrant: boolean } | null } | undefined)?.creditShortfall;
  if (!shortfall || typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/tg/")) return; // the studio shows its own English Stars offer
  const target = shortfall.canGrant ? "/kostnadur#inneignir" : "/inneign";
  if (window.location.pathname === target.split("#")[0]) return;
  toast("Amplify-inneignin dugar ekki", {
    id: "credit-shortfall",
    description: shortfall.canGrant
      ? `${error.message} Þetta er inneign á Amplify-aðganginum þínum, ekki hjá gervigreindarþjónustunni. Sem stjórnandi getur þú bætt við inneign.`
      : error.message,
    action: { label: shortfall.canGrant ? "Bæta við inneign" : "Kaupa inneign", onClick: () => window.location.assign(target) },
  });
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    offerCreditPurchaseIfShort(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers: authHeaders,
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        });
      },
    }),
  ],
});

// "host.example." (trailing dot) is a different origin for cookies and OAuth,
// so move to the canonical host before any query or login can start.
const canonicalHref = canonicalUrlFor(window.location.href);
if (canonicalHref) {
  window.location.replace(canonicalHref);
} else {
  createRoot(document.getElementById("root")!).render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </trpc.Provider>
  );
}
