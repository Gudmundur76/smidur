import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../../../server/routers";
import { getNeonBearerToken } from "./neonAuth";

export async function linkCurrentNeonIdentity() {
  const token = await getNeonBearerToken();
  if (!token) throw new Error("Skráðu þig fyrst inn í Neon Auth.");

  const client = createTRPCProxyClient<AppRouter>({
    links: [httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers: () => ({ Authorization: `Bearer ${token}` }),
      fetch(input, init) {
        return globalThis.fetch(input, { ...(init ?? {}), credentials: "include" });
      },
    })],
  });

  return client.auth.linkNeon.mutate();
}
