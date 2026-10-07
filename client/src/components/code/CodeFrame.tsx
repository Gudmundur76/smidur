import { buildCodeFrameDocument, CODE_FRAME_PROTOCOL, CODE_FRAME_SANDBOX } from "@shared/codeFrame";
import { useEffect, useMemo, useRef } from "react";

export type CodeFrameSubmit = (entityId: string, data: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
export type CodeFrameRuntimeError = { message: string; stack?: string };

type Props = {
  bundle: string;
  css: string;
  title: string;
  onSubmit: CodeFrameSubmit;
  onRuntimeError?: (error: CodeFrameRuntimeError) => void;
  onReady?: () => void;
  onRoute?: (path: string) => void;
  className?: string;
};

type FrameMessage = {
  protocol?: string;
  type?: string;
  id?: unknown;
  entityId?: unknown;
  data?: unknown;
  message?: unknown;
  stack?: unknown;
  path?: unknown;
};

const ENTITY_ID = /^[a-z][a-z0-9-]{1,48}$/;

/**
 * Runs a generated app inside `sandbox="allow-scripts allow-forms"` (opaque origin: no cookies, storage or network).
 * The only bridge is postMessage: form submissions are validated here and on the server before anything is stored.
 */
export function CodeFrame({ bundle, css, title, onSubmit, onRuntimeError, onReady, onRoute, className }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const handlers = useRef({ onSubmit, onRuntimeError, onReady, onRoute });
  handlers.current = { onSubmit, onRuntimeError, onReady, onRoute };

  const srcDoc = useMemo(
    () => buildCodeFrameDocument({ bundle, css, origin: window.location.origin, title }),
    [bundle, css, title],
  );

  useEffect(() => {
    function reply(message: Record<string, unknown>) {
      // The frame has an opaque origin, so "*" is the only possible target; it only ever receives submit results.
      frameRef.current?.contentWindow?.postMessage({ protocol: CODE_FRAME_PROTOCOL, ...message }, "*");
    }

    function onMessage(event: MessageEvent) {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const message = event.data as FrameMessage | null;
      if (!message || message.protocol !== CODE_FRAME_PROTOCOL) return;

      if (message.type === "amplify:submit") {
        const id = typeof message.id === "string" ? message.id.slice(0, 64) : "";
        const entityId = typeof message.entityId === "string" ? message.entityId : "";
        const data = message.data && typeof message.data === "object" && !Array.isArray(message.data) ? (message.data as Record<string, unknown>) : null;
        if (!id) return;
        if (!ENTITY_ID.test(entityId) || !data) {
          reply({ type: "amplify:submit-result", id, ok: false, error: "Formið er ekki rétt tengt." });
          return;
        }
        handlers.current
          .onSubmit(entityId, data)
          .then(result => reply({ type: "amplify:submit-result", id, ok: result.ok, error: result.error }))
          .catch(() => reply({ type: "amplify:submit-result", id, ok: false, error: "Ekki tókst að senda formið. Reyndu aftur." }));
      } else if (message.type === "amplify:error") {
        handlers.current.onRuntimeError?.({
          message: typeof message.message === "string" ? message.message.slice(0, 500) : "Óþekkt villa",
          stack: typeof message.stack === "string" ? message.stack.slice(0, 2000) : undefined,
        });
      } else if (message.type === "amplify:ready") {
        handlers.current.onReady?.();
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
