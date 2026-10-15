/**
 * Phase 106 — /tg/:slug: a published game as a Telegram Mini App.
 * Full-screen game, no site chrome, English UI. Owns Telegram.WebApp and answers the game
 * runtime's `telegram.*` ops; payments use Telegram Stars via WebApp.openInvoice and are
 * confirmed by the server (webhook) before the game is told "paid".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "wouter";
import { CodeFrame, type CodeFrameList, type CodeFrameSubmit, type CodeFrameTelegramHost } from "@/components/code/CodeFrame";
import { trpc } from "@/lib/trpc";
import { toEntityData } from "@shared/entityData";
import { loadTelegramSdk, postJson, prepareWebApp, sleep, telegramWebApp, type WebApp } from "@/lib/telegramWebApp";

const SLUG_PATTERN = /^[a-z0-9-]{3,80}$/;
export default function TelegramPlay() {
  const { slug = "" } = useParams<{ slug: string }>();
  const valid = SLUG_PATTERN.test(slug);
  const query = trpc.projects.shared.useQuery({ slug }, { enabled: valid, retry: false });
  const submit = trpc.projects.sharedSubmit.useMutation();
  const recordView = trpc.projects.sharedView.useMutation();
  const utils = trpc.useUtils();
  const [webApp, setWebApp] = useState<WebApp | null | undefined>(undefined);
  const gameLink = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.lang = "en";
    document.documentElement.classList.add("tg-mode");
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement("meta");
      robots.name = "robots";
      document.head.appendChild(robots);
    }
    robots.content = "noindex";
    let cancelled = false;
    void loadTelegramSdk().then(app => {
      if (cancelled) return;
      if (app) prepareWebApp(app);
      setWebApp(app);
    });
    void fetch(`/api/telegram/config?slug=${encodeURIComponent(slug)}`).then(r => r.json()).then((config: { gameLink?: unknown }) => {
      if (typeof config.gameLink === "string") gameLink.current = config.gameLink;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      document.documentElement.classList.remove("tg-mode");
    };
  }, [slug]);

  const loaded = query.isSuccess;
  useEffect(() => {
    if (!loaded) return;
    const key = `amplify:view:${slug}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch { /* storage blocked */ }
    recordView.mutate({ slug });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, slug]);

  useEffect(() => {
    const title = query.data?.project.listing?.title ?? query.data?.project.name;
    if (title) document.title = title;
  }, [query.data]);

  const host: CodeFrameTelegramHost = useCallback(async (op, payload) => {
    const app = telegramWebApp();
    if (!app) return op === "context" ? { available: false } : { status: "unavailable" };
    const initData = app.initData;
    switch (op) {
      case "context": {
        const user = app.initDataUnsafe.user;
        return {
          available: true,
          user: user ? { id: String(user.id), firstName: user.first_name ?? "Player", username: user.username, languageCode: user.language_code } : null,
          platform: app.platform,
          colorScheme: app.colorScheme,
          startParam: app.initDataUnsafe.start_param ?? null,
        };
      }
      case "haptic": {
        const kind = String(payload.kind ?? "light");
        const haptic = app.HapticFeedback;
        if (!haptic) return null;
        if (kind === "success" || kind === "warning" || kind === "error") haptic.notificationOccurred(kind);
        else if (kind === "selection") haptic.selectionChanged();
        else if (["light", "medium", "heavy", "rigid", "soft"].includes(kind)) haptic.impactOccurred(kind as "light");
        return null;
      }
      case "shop":
        return postJson("/api/telegram/shop", { slug });
      case "purchases":
        return postJson("/api/telegram/purchases", { slug, initData });
      case "buy": {
        const item = String(payload.item ?? "");
        const invoice = await postJson("/api/telegram/invoice", { slug, item, initData });
        if (invoice.status === "owned") return { status: "owned" };
        if (invoice.ok !== true || typeof invoice.link !== "string") return { status: "failed", error: typeof invoice.error === "string" ? invoice.error : "Could not start the payment." };
        const outcome = await new Promise<"paid" | "cancelled" | "failed" | "pending">(resolve => {
          try {
            app.openInvoice(invoice.link as string, resolve);
          } catch {
            resolve("failed");
          }
        });
        if (outcome !== "paid") return { status: outcome };
        // Telegram reports "paid" before our webhook records it; wait for the server's confirmation.
        for (let attempt = 0; attempt < 12; attempt++) {
          const state = await postJson("/api/telegram/purchase", { purchaseId: invoice.purchaseId, initData });
          if (state.status === "paid") return { status: "paid" };
          if (state.status === "failed" || state.status === "refunded") return { status: "failed", error: "The payment was not completed." };
          await sleep(attempt < 4 ? 800 : 1600);
        }
        return { status: "pending", error: "Payment is still being confirmed. It will appear shortly." };
      }
      case "share": {
        const link = gameLink.current ?? `${window.location.origin}/share/${slug}`;
        const text = typeof payload.text === "string" ? payload.text : "";
        app.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`);
        return null;
      }
      case "close":
        app.close();
        return null;
      default:
        return { status: "failed", error: "Unknown Telegram request." };
    }
  }, [slug]);

  const submitFromFrame: CodeFrameSubmit = async (entityId, data) => {
    try {
      await submit.mutateAsync({ slug, entityId, data: toEntityData(data) });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not save." };
    }
  };
  const listFromFrame: CodeFrameList = async entityId => {
    try {
      const result = await utils.entities.publicList.fetch({ slug, entityId });
      return { ok: true, entries: result.entries };
    } catch {
      return { ok: false, error: "Leaderboard is unavailable." };
    }
  };

  const version = query.data?.version;
  if (!valid || query.isError || (query.isSuccess && !(version?.kind === "code" && version.bundle))) {
    return (
      <div className="tg-shell tg-message">
        <h1>Game not found</h1>
        <p>This game is no longer published. Send /games to the bot to see what you can play.</p>
      </div>
    );
  }
  if (query.isLoading || webApp === undefined || !version?.bundle) {
    return <div className="tg-shell tg-message"><div className="loading-orbit" /><p>Loading…</p></div>;
  }
  return (
    <div className="tg-shell">
      <CodeFrame
        bundle={version.bundle}
        css={version.css ?? ""}
        title={query.data?.project.name ?? "Game"}
        onSubmit={submitFromFrame}
        onList={listFromFrame}
        appKey={slug}
        telegram={webApp ? host : undefined}
        className="code-frame tg-frame"
      />
    </div>
  );
}
