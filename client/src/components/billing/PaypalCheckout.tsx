import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { canonicalOrigin } from "@shared/canonicalHost";
import type { CreditPackId } from "@shared/creditPacks";
import { trpc } from "@/lib/trpc";

/**
 * On-page PayPal checkout (PayPal JS SDK Smart Buttons). Buyers pay with their PayPal
 * wallet in a PayPal overlay, or with a debit/credit card in an inline form without a
 * PayPal login. The server creates the order (server-side price) and captures it.
 */

type PaypalNamespace = {
  Buttons: (options: Record<string, unknown>) => {
    isEligible: () => boolean;
    render: (container: HTMLElement) => Promise<void>;
    close: () => Promise<void>;
  };
};

declare global {
  interface Window {
    paypal?: PaypalNamespace;
  }
}

let sdkPromise: Promise<PaypalNamespace> | null = null;
let sdkClientId = "";

function loadPaypalSdk(clientId: string): Promise<PaypalNamespace> {
  if (sdkPromise && sdkClientId === clientId) return sdkPromise;
  sdkClientId = clientId;
  sdkPromise = new Promise<PaypalNamespace>((resolve, reject) => {
    const params = new URLSearchParams({
      "client-id": clientId,
      currency: "EUR",
      intent: "capture",
      components: "buttons",
      "enable-funding": "card",
      "disable-funding": "paylater,venmo,credit",
    });
    const script = document.createElement("script");
    script.src = `https://www.paypal.com/sdk/js?${params.toString()}`;
    script.async = true;
    script.dataset.namespace = "paypal";
    script.onload = () => (window.paypal ? resolve(window.paypal) : reject(new Error("PayPal SDK missing")));
    script.onerror = () => {
      sdkPromise = null;
      script.remove();
      reject(new Error("PayPal SDK failed to load"));
    };
    document.head.appendChild(script);
  });
  return sdkPromise;
}

type Props = {
  clientId: string;
  packId: CreditPackId;
  onPaid: (credits: number) => void;
  onFallback: () => void;
};

export function PaypalCheckout({ clientId, packId, onPaid, onFallback }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "capturing" | "error">("loading");
  const create = trpc.billing.paypalCheckout.useMutation();
  const confirm = trpc.billing.paypalConfirm.useMutation();
  const createRef = useRef(create.mutateAsync);
  const confirmRef = useRef(confirm.mutateAsync);
  const paidRef = useRef(onPaid);
  createRef.current = create.mutateAsync;
  confirmRef.current = confirm.mutateAsync;
  paidRef.current = onPaid;

  useEffect(() => {
    let disposed = false;
    let buttons: ReturnType<PaypalNamespace["Buttons"]> | null = null;
    setState("loading");
    loadPaypalSdk(clientId)
      .then(paypal => {
        if (disposed || !container.current) return;
        container.current.innerHTML = "";
        buttons = paypal.Buttons({
          style: { layout: "vertical", color: "black", shape: "rect", label: "pay", height: 48 },
          createOrder: async () => {
            const result = await createRef.current({ packId, returnOrigin: canonicalOrigin(window.location.href), embedded: true });
            return result.orderId;
          },
          onApprove: async (data: { orderID: string }, actions: { restart?: () => Promise<void> }) => {
            setState("capturing");
            try {
              const result = await confirmRef.current({ orderId: data.orderID });
              if (result.declined && actions.restart) {
                setState("ready");
                toast.error("Greiðslunni var hafnað. Prófaðu annað kort eða annan greiðslumáta.");
                return actions.restart();
              }
              if (result.status === "paid") {
                paidRef.current(result.credits);
                return;
              }
              setState("ready");
              toast("Greiðslan er í vinnslu", { description: "Inneignin bætist sjálfkrafa við þegar PayPal staðfestir hana." });
            } catch (error) {
              setState("ready");
              toast.error(error instanceof Error ? error.message : "Ekki tókst að staðfesta greiðsluna.");
            }
          },
          onCancel: () => toast("Hætt var við greiðsluna. Engin upphæð var gjaldfærð."),
          onError: (error: unknown) => {
            console.warn("[PayPal] Buttons error", error);
            setState("ready");
            toast.error("Greiðslan tókst ekki. Reyndu aftur eða veldu annan greiðslumáta.");
          },
        });
        if (!buttons.isEligible()) {
          setState("error");
          return;
        }
        return buttons.render(container.current).then(() => {
          if (!disposed) setState("ready");
        });
      })
      .catch(error => {
        console.warn("[PayPal] SDK", error);
        if (!disposed) setState("error");
      });
    return () => {
      disposed = true;
      buttons?.close().catch(() => undefined);
    };
  }, [clientId, packId]);

  return (
    <div className="paypal-checkout" aria-busy={state === "loading" || state === "capturing"}>
      {state === "loading" && (
        <p className="paypal-checkout-status">
          <Loader2 size={15} className="spin" aria-hidden="true" /> Hleð greiðsluleiðum…
        </p>
      )}
      {state === "capturing" && (
        <p className="paypal-checkout-status">
          <Loader2 size={15} className="spin" aria-hidden="true" /> Staðfesti greiðsluna…
        </p>
      )}
      {state === "error" && (
        <p className="paypal-checkout-status is-error">
          Ekki tókst að hlaða greiðsluhnöppum hér.{" "}
          <button type="button" className="paypal-checkout-fallback" onClick={onFallback}>
            Greiða á síðu PayPal í staðinn
          </button>
        </p>
      )}
      <div ref={container} className="paypal-checkout-buttons" hidden={state === "error" || state === "capturing"} />
    </div>
  );
}
