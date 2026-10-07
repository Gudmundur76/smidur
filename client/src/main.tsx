import { trpc } from "@/lib/trpc";
import { COOKIE_NAME, UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { toast } from "sonner";
import App from "./App";
import { startLogin } from "./const";
import { getNeonBearerToken, neonWaitBudgetMs } from "./lib/neonAuth";
import { canonicalUrlFor } from "@shared/canonicalHost";
import "./index.css";

const queryClient = new QueryClient();

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.data?.code === "UNAUTHORIZED" || error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  startLogin(`${window.location.pathname}${window.location.search}`);
};

// Any paid action (build, version, visual) that fails for lack of credits
// offers a direct path to buy more, without each screen wiring its own link.
const offerCreditPurchaseIfShort = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined" || window.location.pathname === "/inneign") return;
  if (error.data?.code !== "PRECONDITION_FAILED" || !/inneign/i.test(error.message)) return;
  toast("Inneignin dugar ekki", {
    id: "credit-shortfall",
    description: error.message,
    action: { label: "Kaupa inneign", onClick: () => window.location.assign("/inneign") },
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
      async headers() {
        // Preview auto-login fallback: when the browser blocks iframe cookies
        // (Safari ITP / private browsing / WebView), the runtime mirrors the
        // session into sessionStorage so we can forward it as a Bearer token.
        // The regular OAuth cookie flow keeps working and takes priority server-side.
        try {
          const raw = sessionStorage.getItem("manus-cookie");
          if (raw) {
            const prefix = `${COOKIE_NAME}=`;
            const pair = raw.split(";").find(s => s.trim().startsWith(prefix));
            const token = pair?.trim().slice(prefix.length);
            if (token) {
              return { Authorization: `Bearer ${token}` };
            }
          }
        } catch {
          // sessionStorage unavailable
        }
        // Neon Auth is a secondary identity: never let a slow Neon answer hold back the request.
        const neonToken = await getNeonBearerToken({ maxWaitMs: neonWaitBudgetMs() });
        return neonToken ? { Authorization: `Bearer ${neonToken}` } : {};
      },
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
