import { useCallback, useMemo } from "react";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { canonicalOrigin } from "@shared/canonicalHost";
import type { CreditPackId } from "@shared/creditPacks";
import { trpc } from "@/lib/trpc";
import { useT } from "@/lib/i18n";
import { track } from "@/lib/track";

/**
 * On-page Stripe Embedded Checkout. The server creates the Checkout Session (price comes from
 * the server-side pack table, never from the browser) and returns only its client secret.
 * Stripe renders card / wallet fields inside the page; credits are granted by the webhook and
 * re-confirmed on return (/inneign?kaup=<session>).
 */
type Props = { publishableKey: string; packId: CreditPackId; currency?: "isk" | "usd" };

export function StripeCheckout({ publishableKey, packId, currency }: Props) {
  const t = useT();
  const create = trpc.billing.checkout.useMutation();
  const createRef = create.mutateAsync;
  const stripePromise = useMemo(() => loadStripe(publishableKey), [publishableKey]);
  const fetchClientSecret = useCallback(async () => {
    track("checkout-start", { pack: packId });
    const result = await createRef({ packId, returnOrigin: canonicalOrigin(window.location.href), embedded: true, currency });
    if (!result.clientSecret) throw new Error(t("Greiðslusíða fannst ekki.", "Checkout was not found."));
    return result.clientSecret;
    // createRef identity changes each render; the pack is the only real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packId, currency]);
  return (
    <div className="stripe-checkout">
      <EmbeddedCheckoutProvider key={`${packId}-${currency ?? "isk"}`} stripe={stripePromise} options={{ fetchClientSecret }}>
        <EmbeddedCheckout />
      </EmbeddedCheckoutProvider>
    </div>
  );
}
