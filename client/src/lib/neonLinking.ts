import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "../../../server/routers";
import { getNeonBearerToken } from "./neonAuth";
import { getLang } from "./i18n";

export async function linkCurrentNeonIdentity() {
  // Always ask Neon for the token of the session that was just created.
  const token = await getNeonBearerToken({ fresh: true });
  const signInFirst = { is: "Skráðu þig fyrst inn í Neon Auth.", en: "Sign in to Neon Auth first." };
  if (!token) throw new Error(signInFirst[getLang()]);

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
