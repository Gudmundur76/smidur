/**
 * Phase 111: Main Mini App entry (BotFather → Configure Mini App → https://amplify.is/tg/launch).
 * Links like t.me/Amplifygamebot?startapp=<slug>__r<ref>__s<beat> open here inside the chat they were
 * tapped in; we route client-side (the SDK and its signed initData, incl. chat_instance, stay loaded).
 */
import { useEffect } from "react";
import { useLocation } from "wouter";
import { decodeStartParam } from "@shared/telegram";
import { loadTelegramSdk } from "@/lib/telegramWebApp";

export default function TelegramLaunch() {
  const [, navigate] = useLocation();
  useEffect(() => {
    document.documentElement.lang = "en";
    let cancelled = false;
    void loadTelegramSdk().then(app => {
      if (cancelled) return;
      const fromUrl = new URLSearchParams(window.location.search).get("tgWebAppStartParam");
      const start = decodeStartParam(app?.initDataUnsafe.start_param ?? fromUrl);
      const query = new URLSearchParams();
      if (start?.ref) query.set("ref", start.ref);
      if (start?.beat) query.set("beat", String(start.beat));
      const suffix = query.toString() ? `?${query}` : "";
      if (start?.target === "game" && start.slug) navigate(`/tg/${encodeURIComponent(start.slug)}${suffix}`, { replace: true });
      else navigate(`/tg/studio${suffix}`, { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);
  return (
    <div className="tg-shell">
      <p className="tg-message">Loading…</p>
    </div>
  );
}
