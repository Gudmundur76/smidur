import { normalizeSelection, type ElementSelection } from "@shared/elementSelection";
import { appApiRequest, currentAppUser } from "@/lib/appSession";
import { buildCodeFrameDocument, CODE_FRAME_PROTOCOL, CODE_FRAME_SANDBOX } from "@shared/codeFrame";
import { useEffect, useMemo, useRef } from "react";
import { CHECKOUT_SESSION_ID, isStripeCheckoutUrl, PAYMENT_CANCEL_PARAM, PAYMENT_RETURN_PARAM } from "@shared/appPayments";
import { useT } from "@/lib/i18n";

export type CodeFrameSubmit = (entityId: string, data: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
export type CodeFrameListEntry = { data: Record<string, unknown>; createdAt: string };
export type CodeFrameList = (entityId: string) => Promise<{ ok: boolean; entries?: CodeFrameListEntry[]; error?: string }>;
export type CodeFrameRuntimeError = { message: string; stack?: string };
/** Phase 50: result of an in-frame playtest (synthetic input + error/frame collection). */
export type CodeFramePlaytestReport = { errors: string[]; frames: number; canvas: boolean };
/** Phase 52: result of an in-frame screenshot capture for the visual review loop. */
export type CodeFrameScreenshot = { ok: boolean; image?: string; error?: string };
/** Phase 106: Telegram Mini App host (only /tg/:slug provides it); answers runtime `telegram.*` ops. */
export type CodeFrameTelegramHost = (op: string, payload: Record<string, unknown>) => Promise<unknown>;

type Props = {
  bundle: string;
  css: string;
  title: string;
  onSubmit: CodeFrameSubmit;
  onList?: CodeFrameList;
  /** Web leaderboard: the game reported a finished run (published games only). */
  onScore?: (score: number, nick?: string) => void;
  onRuntimeError?: (error: CodeFrameRuntimeError) => void;
  /** Called when the frame finishes an automated playtest (Phase 50). */
  onPlaytest?: (report: CodeFramePlaytestReport) => void;
  /** When true, the frame runs a playtest automatically ~0.8s after it signals ready. */
  autoPlaytest?: boolean;
  /** Called when the frame answers a screenshot request (Phase 52 visual review). */
  onScreenshot?: (result: CodeFrameScreenshot) => void;
  /** When true, a screenshot is requested automatically after a clean playtest report. */
  autoReview?: boolean;
  /** Phase 71: websites — request one screenshot ~2.5s after ready (no playtest). */
  reviewOnReady?: boolean;
  onReady?: () => void;
  onRoute?: (path: string) => void;
  /** Phase 69: app backend key (published slug, or `p<projectId>` in the builder) for auth + data calls. */
  appKey?: string;
  /** Phase 70: "Velja hluta" — outline + click-to-select inside the frame. */
  inspecting?: boolean;
  onSelect?: (selection: ElementSelection) => void;
  onSelectCancel?: () => void;
  telegram?: CodeFrameTelegramHost;
  className?: string;
};

/** Phase 92: anonymous, per-app id stored on the Amplify origin (apps cannot read each other's ids). */
function hostDeviceId(appKey: string) {
  const key = `amplify:device:${appKey.slice(0, 90)}`;
  const fresh = () => {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  };
  try {
    const stored = window.localStorage.getItem(key);
    if (stored && /^[a-f0-9]{24}$/.test(stored)) return stored;
    const next = fresh();
    window.localStorage.setItem(key, next);
    return next;
  } catch {
    return fresh();
  }
}

type FrameMessage = {
  op?: unknown;
  payload?: unknown;
  protocol?: string;
  type?: string;
  id?: unknown;
  entityId?: unknown;
  data?: unknown;
  message?: unknown;
  stack?: unknown;
  path?: unknown;
  errors?: unknown;
  frames?: unknown;
  canvas?: unknown;
  ok?: unknown;
  image?: unknown;
  error?: unknown;
  method?: unknown;
  body?: unknown;
  selection?: unknown;
};

const ENTITY_ID = /^[a-z][a-z0-9-]{1,48}$/;

/**
 * Runs a generated app inside `sandbox="allow-scripts allow-forms"` (opaque origin: no cookies, storage or network).
 * The only bridge is postMessage: form submissions are validated here and on the server before anything is stored.
 */
export function CodeFrame({ bundle, css, title, onSubmit, onList, onScore, onRuntimeError, onPlaytest, autoPlaytest, onScreenshot, autoReview, reviewOnReady, onReady, onRoute, appKey, inspecting, onSelect, onSelectCancel, telegram, className }: Props) {
  const t = useT();
  // The message bridge is wired once; keep the translator fresh for language switches.
  const tRef = useRef(t);
  tRef.current = t;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const handlers = useRef({ onSubmit, onList, onScore, onRuntimeError, onPlaytest, autoPlaytest, onScreenshot, autoReview, reviewOnReady, onReady, onRoute, appKey, inspecting, onSelect, onSelectCancel, telegram });
  handlers.current = { onSubmit, onList, onScore, onRuntimeError, onPlaytest, autoPlaytest, onScreenshot, autoReview, reviewOnReady, onReady, onRoute, appKey, inspecting, onSelect, onSelectCancel, telegram };

  useEffect(() => {
    frameRef.current?.contentWindow?.postMessage({ protocol: CODE_FRAME_PROTOCOL, type: "amplify:inspect", on: inspecting === true }, "*");
  }, [inspecting]);

  const srcDoc = useMemo(
    () => buildCodeFrameDocument({ bundle, css, origin: window.location.origin, title }),
    [bundle, css, title],
  );

  useEffect(() => {
    function reply(message: Record<string, unknown>) {
      // The frame has an opaque origin, so "*" is the only possible target; it only ever receives submit results.
      frameRef.current?.contentWindow?.postMessage({ protocol: CODE_FRAME_PROTOCOL, ...message }, "*");
    }

    function pushPaymentReturn() {
      // Phase 88: Stripe returns the buyer to this page with ?amplify_paid=cs_… or ?amplify_cancelled=1.
      const url = new URL(window.location.href);
      const sessionId = url.searchParams.get(PAYMENT_RETURN_PARAM);
      const cancelled = url.searchParams.get(PAYMENT_CANCEL_PARAM);
      if (!(sessionId && CHECKOUT_SESSION_ID.test(sessionId)) && !cancelled) return;
      reply({ type: "amplify:payment-return", sessionId: sessionId && CHECKOUT_SESSION_ID.test(sessionId) ? sessionId : null, cancelled: !sessionId });
      url.searchParams.delete(PAYMENT_RETURN_PARAM);
      url.searchParams.delete(PAYMENT_CANCEL_PARAM);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
    function pushUser() {
      const key = handlers.current.appKey;
      if (!key) {
        reply({ type: "amplify:user", user: null, available: false });
        return;
      }
      currentAppUser(key)
        .then(user => reply({ type: "amplify:user", user: user ? JSON.parse(JSON.stringify(user)) : null, available: true }))
        .catch(() => reply({ type: "amplify:user", user: null, available: true }));
    }

    function onMessage(event: MessageEvent) {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const message = event.data as FrameMessage | null;
      if (!message || message.protocol !== CODE_FRAME_PROTOCOL) return;

      if (message.type === "amplify:select") {
        const selection = normalizeSelection(message.selection);
        if (selection) handlers.current.onSelect?.(selection);
        else handlers.current.onSelectCancel?.();
        return;
      }
      if (message.type === "amplify:select-cancel") {
        handlers.current.onSelectCancel?.();
        return;
      }
      if (message.type === "amplify:score") {
        const p = message.payload && typeof message.payload === "object" ? (message.payload as Record<string, unknown>) : {};
        const score = typeof p.score === "number" ? p.score : NaN;
        if (Number.isFinite(score) && score > 0) handlers.current.onScore?.(Math.floor(score), typeof p.nick === "string" ? p.nick.slice(0, 16) : undefined);
        return;
      }
      if (message.type === "amplify:submit") {
        const id = typeof message.id === "string" ? message.id.slice(0, 64) : "";
        const entityId = typeof message.entityId === "string" ? message.entityId : "";
        const data = message.data && typeof message.data === "object" && !Array.isArray(message.data) ? (message.data as Record<string, unknown>) : null;
        if (!id) return;
        if (!ENTITY_ID.test(entityId) || !data) {
          reply({ type: "amplify:submit-result", id, ok: false, error: tRef.current("Formið er ekki rétt tengt.", "The form is not connected correctly.") });
          return;
        }
        handlers.current
          .onSubmit(entityId, data)
          .then(result => reply({ type: "amplify:submit-result", id, ok: result.ok, error: result.error }))
          .catch(() => reply({ type: "amplify:submit-result", id, ok: false, error: tRef.current("Ekki tókst að senda formið. Reyndu aftur.", "Could not submit the form. Try again.") }));
      } else if (message.type === "amplify:list") {
        const id = typeof message.id === "string" ? message.id.slice(0, 64) : "";
        const entityId = typeof message.entityId === "string" ? message.entityId : "";
        if (!id) return;
        if (!ENTITY_ID.test(entityId) || !handlers.current.onList) {
          reply({ type: "amplify:list-result", id, ok: false, error: tRef.current("Stigataflan er ekki tengd.", "The leaderboard is not connected.") });
          return;
        }
        handlers.current
          .onList(entityId)
          .then(result => {
            const entries = Array.isArray(result.entries)
              ? result.entries.slice(0, 25).map(entry => ({
                  data: entry.data && typeof entry.data === "object" ? JSON.parse(JSON.stringify(entry.data)) : {},
                  createdAt: String(entry.createdAt ?? ""),
                }))
              : undefined;
            reply({ type: "amplify:list-result", id, ok: result.ok, entries, error: result.error });
          })
          .catch(() => reply({ type: "amplify:list-result", id, ok: false, error: tRef.current("Ekki tókst að sækja listann.", "Could not fetch the list.") }));
      } else if (message.type === "amplify:telegram") {
        const id = typeof message.id === "string" ? message.id.slice(0, 64) : "";
        if (!id) return;
        const host = handlers.current.telegram;
        const op = typeof message.op === "string" ? message.op.slice(0, 24) : "";
        const payload = message.payload && typeof message.payload === "object" ? (message.payload as Record<string, unknown>) : {};
        if (!host) {
          reply({ type: "amplify:telegram-result", id, result: op === "context" ? { available: false } : { status: "unavailable" } });
          return;
        }
        host(op, payload)
          .then(result => reply({ type: "amplify:telegram-result", id, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) }))
          .catch(() => reply({ type: "amplify:telegram-result", id, result: { status: "failed", error: "Telegram request failed." } }));
      } else if (message.type === "amplify:device") {
        // Phase 92: anonymous per-app device id kept by the host (the opaque-origin frame has no storage).
        const id = typeof message.id === "string" ? message.id.slice(0, 64) : "";
        if (!id) return;
        reply({ type: "amplify:device-result", id, deviceId: hostDeviceId(handlers.current.appKey ?? "preview") });
      } else if (message.type === "amplify:api") {
        // Phase 69: auth + data calls. The host attaches the session token; the frame never sees it.
        const id = typeof message.id === "string" ? message.id.slice(0, 64) : "";
        if (!id) return;
        const key = handlers.current.appKey;
        if (!key) {
          reply({ type: "amplify:api-result", id, status: 503, body: { ok: false, error: tRef.current("Gagnagrunnur appsins er ekki tengdur í þessari sýn.", "The app's database is not connected in this view.") } });
          return;
        }
        appApiRequest(key, message.method, message.path, message.body)
          .then(result => {
            reply({ type: "amplify:api-result", id, status: result.status, body: JSON.parse(JSON.stringify(result.body)) });
            // Phase 88: the sandboxed frame cannot leave the page; the host opens Stripe Checkout itself.
            const checkoutUrl = (result.body as Record<string, unknown>)?.url;
            if (message.method === "POST" && message.path === "/payments/checkout" && result.status === 200 && isStripeCheckoutUrl(checkoutUrl)) {
              window.location.assign(checkoutUrl);
            }
            if (result.authChanged) pushUser();
          })
          .catch(() => reply({ type: "amplify:api-result", id, status: 0, body: { ok: false, error: tRef.current("Ekki tókst að ná í gögnin.", "Could not fetch the data.") } }));
      } else if (message.type === "amplify:error") {
        handlers.current.onRuntimeError?.({
          message: typeof message.message === "string" ? message.message.slice(0, 500) : tRef.current("Óþekkt villa", "Unknown error"),
          stack: typeof message.stack === "string" ? message.stack.slice(0, 2000) : undefined,
        });
      } else if (message.type === "amplify:playtest-report") {
        const errors = Array.isArray(message.errors)
          ? message.errors.filter((entry): entry is string => typeof entry === "string").slice(0, 3).map(entry => entry.slice(0, 300))
          : [];
        handlers.current.onPlaytest?.({ errors, frames: typeof message.frames === "number" ? message.frames : 0, canvas: message.canvas === true });
        // Phase 52: a clean playtest triggers the visual review screenshot right away.
        if (handlers.current.autoReview && errors.length === 0) {
          window.setTimeout(() => reply({ type: "amplify:screenshot" }), 400);
        }
      } else if (message.type === "amplify:screenshot-result") {
        handlers.current.onScreenshot?.({
          ok: message.ok === true,
          image: typeof message.image === "string" ? message.image : undefined,
          error: typeof message.error === "string" ? message.error : undefined,
        });
      } else if (message.type === "amplify:ready") {
        handlers.current.onReady?.();
        pushUser();
        pushPaymentReturn();
        if (handlers.current.inspecting) reply({ type: "amplify:inspect", on: true });
        if (handlers.current.reviewOnReady && !handlers.current.autoPlaytest) window.setTimeout(() => reply({ type: "amplify:screenshot" }), 2500);
        if (handlers.current.autoPlaytest) window.setTimeout(() => reply({ type: "amplify:playtest" }), 800);
      } else if (message.type === "amplify:route" && typeof message.path === "string") {
        handlers.current.onRoute?.(message.path.slice(0, 200));
      }
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      ref={frameRef}
      className={className ?? "code-frame"}
      title={title}
      sandbox={CODE_FRAME_SANDBOX}
      srcDoc={srcDoc}
      referrerPolicy="no-referrer"
    />
  );
}
