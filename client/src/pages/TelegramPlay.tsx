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
import { loadAdsGram, loadTelegramSdk, postJson, prepareWebApp, sleep, telegramWebApp, type WebApp } from "@/lib/telegramWebApp";

const SLUG_PATTERN = /^[a-z0-9-]{3,80}$/;
const ID_PATTERN = /^[1-9][0-9]{0,19}$/;
/** Phase 110: ?ref=<telegram id>&beat=<score> from challenge links (bot web_app buttons). */
function viralParams() {
  const query = new URLSearchParams(window.location.search);
  const ref = query.get("ref");
  const beat = Number(query.get("beat"));
  return { ref: ref && ID_PATTERN.test(ref) ? ref : null, beat: Number.isFinite(beat) && beat > 0 ? Math.floor(beat) : null };
}
export default function TelegramPlay() {
  const { slug = "" } = useParams<{ slug: string }>();
  const valid = SLUG_PATTERN.test(slug);
  const query = trpc.projects.shared.useQuery({ slug }, {
    enabled: valid,
    // Retry transient failures (cold start, redeploy, flaky mobile network); a real NOT_FOUND is final.
    retry: (count, error) => error.data?.code !== "NOT_FOUND" && count < 3,
    retryDelay: attempt => Math.min(800 * 2 ** attempt, 4000),
  });
  const submit = trpc.projects.sharedSubmit.useMutation();
  const recordView = trpc.projects.sharedView.useMutation();
  const utils = trpc.useUtils();
  const [webApp, setWebApp] = useState<WebApp | null | undefined>(undefined);
  const gameLink = useRef<string | null>(null);
  const growth = useRef<{ adsBlockId: string | null; storyImage: string | null }>({ adsBlockId: null, storyImage: null });
  const viral = useRef(viralParams());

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
      // A friend's link: credit the inviter (first touch wins, server ignores self/known users).
      const ref = viral.current.ref;
      if (app && ref && String(app.initDataUnsafe.user?.id ?? "") !== ref) void postJson("/api/telegram/referral", { initData: app.initData, ref, slug });
    });
    void fetch(`/api/telegram/config?slug=${encodeURIComponent(slug)}`).then(r => r.json()).then((config: { gameLink?: unknown; adsBlockId?: unknown; storyImage?: unknown }) => {
      if (typeof config.gameLink === "string") gameLink.current = config.gameLink;
      growth.current = {
        adsBlockId: typeof config.adsBlockId === "string" ? config.adsBlockId : null,
        storyImage: typeof config.storyImage === "string" ? config.storyImage : null,
      };
      if (growth.current.adsBlockId) void loadAdsGram(growth.current.adsBlockId);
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
          challenge: viral.current.beat ? { score: viral.current.beat } : null,
          ads: Boolean(growth.current.adsBlockId),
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
      case "consume":
        return postJson("/api/telegram/consume", { slug, initData, item: String(payload.item ?? "") });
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
        const text = typeof payload.text === "string" ? payload.text : "";
        const score = typeof payload.score === "number" ? payload.score : null;
        // Rich card (key art + Play button) when supported; otherwise Telegram's share-url sheet.
        const prepared = await postJson("/api/telegram/share", { slug, initData, text, score });
        if (prepared.ok === true && typeof prepared.id === "string" && app.shareMessage && app.isVersionAtLeast("8.0")) {
          const sent = await new Promise<boolean>(resolve => {
            try { app.shareMessage!(prepared.id as string, ok => resolve(Boolean(ok))); } catch { resolve(false); }
          });
          return { sent };
        }
        const link = typeof prepared.link === "string" ? prepared.link : gameLink.current ?? `${window.location.origin}/share/${slug}`;
        const caption = typeof prepared.text === "string" ? prepared.text : text;
        app.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(caption)}`);
        return { sent: false };
      }
      case "story": {
        const image = growth.current.storyImage;
        if (!image || !app.shareToStory || !app.isVersionAtLeast("7.8")) return { ok: false };
        const text = (typeof payload.text === "string" ? payload.text : "").slice(0, 200);
        const link = gameLink.current;
        const premium = app.initDataUnsafe.user?.is_premium === true;
        try {
          app.shareToStory(image, { text, ...(premium && link ? { widget_link: { url: link, name: "Play now" } } : {}) });
          return { ok: true };
        } catch {
          return { ok: false };
        }
      }
      case "chatBoard":
        return postJson("/api/telegram/chat-board", { slug, initData });
      case "chatScore": {
        const score = typeof payload.score === "number" && Number.isFinite(payload.score) ? Math.max(0, Math.floor(payload.score)) : null;
        if (score == null) return { ok: false };
        const result = await postJson("/api/telegram/chat-score", { slug, initData, score });
        if (result.improved === true && Array.isArray(result.passed) && result.passed.length) app.HapticFeedback?.notificationOccurred("success");
        return result;
      }
      case "home": {
        if (app.addToHomeScreen && app.isVersionAtLeast("8.0")) {
          try { app.addToHomeScreen(); } catch { /* unsupported device */ }
        }
        return null;
      }
      case "ad": {
        const block = growth.current.adsBlockId;
        const controller = block ? await loadAdsGram(block) : null;
        if (!controller) return { status: "unavailable" };
        try {
          const result = await controller.show();
          return { status: result.done ? "rewarded" : "skipped" };
        } catch {
          return { status: "skipped" };
        }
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
  const missing = !valid || query.error?.data?.code === "NOT_FOUND" || (query.isSuccess && !(version?.kind === "code" && version.bundle));
  if (missing) {
    return (
      <div className="tg-shell tg-message">
        <h1>Game not found</h1>
        <p>This game is no longer published. Send /games to the bot to see what you can play.</p>
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="tg-shell tg-message">
        <h1>Could not load the game</h1>
        <p>Something went wrong on our side or with your connection. Your progress is safe.</p>
        <button type="button" className="tg-btn" onClick={() => void query.refetch()}>Try again</button>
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
