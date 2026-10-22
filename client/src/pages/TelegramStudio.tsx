/**
 * Phase 108 — /tg/studio: Amplify Game Studio as a Telegram Mini App (English, 2D games).
 *
 * Sign in with Telegram (verified initData → Amplify session), describe a game, watch the
 * engine build it, play it, request changes, publish and share — all inside Telegram.
 * Credits are bought with Telegram Stars; the server grants them only after Telegram's
 * successful_payment webhook. Builds use the same tRPC procedures and credit rules as amplify.is.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TRPCClientError } from "@trpc/client";
import { BUILD_COST_CREDITS, COOKIE_NAME } from "@shared/const";
import { inferMarketFromLocale } from "@shared/locales";
import { STUDIO_GENRES, studioBrief, type StudioGenreId } from "@shared/telegramStudio";
import { CodeFrame, type CodeFrameRuntimeError } from "@/components/code/CodeFrame";
import { trpc } from "@/lib/trpc";
import { loadTelegramSdk, postJson, prepareWebApp, sleep, telegramWebApp, type WebApp } from "@/lib/telegramWebApp";
import { track } from "@/lib/track";

type Pack = { id: string; title: string; description: string; stars: number; credits: number; games: number };
type Referrals = { bonus: number; link: string | null; invited: number; qualified: number; creditsEarned: number };
type Session = { name: string; packs: Pack[]; botUsername: string | null; startParam: string | null; referrals: Referrals | null };

const IDEAS = [
  "A fox runs across glowing aurora cliffs, collecting rune stones and dodging ice spikes.",
  "Neon arcade racer along a fjord road at night with drifting and boost pads.",
  "Vertical shooter over a frozen ocean: waves of drones and a giant kraken boss.",
  "Match glowing runes to break a curse — combos summon lightning.",
];

const PHASE_LABEL: Record<string, string> = {
  planning: "Designing the game",
  writing: "Writing the code",
  compiling: "Compiling",
  fixing: "Fixing and playtesting",
};

function friendlyError(error: unknown) {
  if (error instanceof TRPCClientError) {
    const data = error.data as { creditShortfall?: unknown; code?: string } | undefined;
    if (data?.creditShortfall) return "shortfall";
    if (data?.code === "TOO_MANY_REQUESTS") return "Too many requests. Wait a moment and try again.";
  }
  return "Something went wrong. Please try again.";
}

function storeBearer(token: string) {
  try { window.sessionStorage.setItem("manus-cookie", `${COOKIE_NAME}=${token}`); } catch { /* storage blocked */ }
}

export default function TelegramStudio() {
  const [webApp, setWebApp] = useState<WebApp | null | undefined>(undefined);
  const [session, setSession] = useState<Session | null>(null);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [shopOpen, setShopOpen] = useState(false);
  const utils = trpc.useUtils();

  useEffect(() => {
    document.documentElement.lang = "en";
    document.documentElement.classList.add("tg-mode");
    document.title = "Amplify Game Studio";
    let cancelled = false;
    void loadTelegramSdk().then(async app => {
      if (cancelled) return;
      setWebApp(app);
      if (!app) return;
      prepareWebApp(app, { fullscreen: false });
      const ref = new URLSearchParams(window.location.search).get("ref");
      const reply = await postJson("/api/telegram/studio/session", { initData: app.initData, ...(ref && /^[1-9][0-9]{0,19}$/.test(ref) ? { ref } : {}) });
      if (cancelled) return;
      if (reply.ok !== true || typeof reply.token !== "string") {
        setSignInError(typeof reply.error === "string" ? reply.error : "Could not sign in with Telegram.");
        return;
      }
      storeBearer(reply.token);
      const user = reply.user as { name?: string } | undefined;
      setSession({
        name: user?.name ?? "Player",
        packs: Array.isArray(reply.packs) ? (reply.packs as Pack[]) : [],
        botUsername: typeof reply.botUsername === "string" ? reply.botUsername : null,
        startParam: typeof reply.startParam === "string" ? reply.startParam : null,
        referrals: reply.referrals && typeof reply.referrals === "object" ? (reply.referrals as Referrals) : null,
      });
      await utils.invalidate();
    });
    return () => {
      cancelled = true;
      document.documentElement.classList.remove("tg-mode");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (webApp === undefined || (webApp && !session && !signInError)) {
    return <div className="tg-shell tg-message"><div className="loading-orbit" /><p>Opening Amplify Game Studio…</p></div>;
  }
  if (!webApp) {
    return (
      <div className="tg-shell tg-message">
        <h1>Amplify Game Studio</h1>
        <p>Open the studio inside Telegram to build games with your Telegram account.</p>
        <a className="ts-btn ts-btn-primary" href="https://t.me/Amplifygamebot?start=studio">Open in Telegram</a>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="tg-shell tg-message">
        <h1>Sign-in failed</h1>
        <p>{signInError}</p>
        <button type="button" className="ts-btn ts-btn-primary" onClick={() => window.location.reload()}>Try again</button>
      </div>
    );
  }
  return (
    <div className="ts-shell">
      <StudioHeader session={session} onBack={projectId ? () => setProjectId(null) : null} onCredits={() => setShopOpen(true)} />
      {projectId
        ? <ProjectView projectId={projectId} webApp={webApp} session={session} onShortfall={() => setShopOpen(true)} />
        : <HomeView session={session} onOpen={setProjectId} onShortfall={() => setShopOpen(true)} webApp={webApp} />}
      {shopOpen && <CreditShop packs={session.packs} webApp={webApp} onClose={() => setShopOpen(false)} />}
    </div>
  );
}

function StudioHeader({ session, onBack, onCredits }: { session: Session; onBack: (() => void) | null; onCredits: () => void }) {
  const balance = trpc.credits.balance.useQuery(undefined, { retry: false, refetchOnWindowFocus: true });
  return (
    <header className="ts-header">
      {onBack
        ? <button type="button" className="ts-back" onClick={onBack} aria-label="Back to your games">←</button>
        : <span className="ts-mark" aria-hidden="true">A</span>}
      <div className="ts-title">
        <strong>Game Studio</strong>
        <span>Hi, {session.name}</span>
      </div>
      <button type="button" className="ts-credits" onClick={onCredits}>
        <span className="ts-credits-num">{balance.data ?? "–"}</span>
        <span>credits</span>
        <span className="ts-credits-plus" aria-hidden="true">+</span>
      </button>
    </header>
  );
}

function HomeView({ session, onOpen, onShortfall, webApp }: { session: Session; onOpen: (id: number) => void; onShortfall: () => void; webApp: WebApp }) {
  const [idea, setIdea] = useState("");
  const [genre, setGenre] = useState<StudioGenreId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const start = trpc.projects.start.useMutation({ onSuccess: () => track("build-start", { surface: "telegram" }) });
  const projects = trpc.projects.list.useQuery(undefined, { retry: false });
  const balance = trpc.credits.balance.useQuery(undefined, { retry: false });
  const utils = trpc.useUtils();
  const games = useMemo(() => (projects.data ?? []).slice(0, 30), [projects.data]);
  const ready = idea.trim().length >= 12;

  const build = async () => {
    setError(null);
    if ((balance.data ?? 0) < BUILD_COST_CREDITS) { onShortfall(); return; }
    try {
      const result = await start.mutateAsync({
        prompt: studioBrief(idea, genre),
        idempotencyKey: crypto.randomUUID(),
        game: true,
        locale: "en-US",
        market: inferMarketFromLocale("en-US"),
      });
      webApp.HapticFeedback?.notificationOccurred("success");
      void utils.credits.balance.invalidate();
      void utils.projects.list.invalidate();
      onOpen(result.projectId);
    } catch (err) {
      const message = friendlyError(err);
      webApp.HapticFeedback?.notificationOccurred("error");
      if (message === "shortfall") onShortfall();
      else setError(message);
    }
  };

  return (
    <main className="ts-main">
      <section className="ts-hero">
        <p className="ts-eyebrow">AI game engine · 2D</p>
        <h1>Describe a game. Play it in minutes.</h1>
        <p className="ts-lede">Amplify writes the code, playtests it and fixes it. Your game runs right here in Telegram and you can share it with anyone.</p>
      </section>

      <section className="ts-composer" aria-label="New game">
        <div className="ts-genres" role="group" aria-label="Genre">
          {STUDIO_GENRES.map(entry => (
            <button key={entry.id} type="button" className={entry.id === genre ? "is-active" : ""} aria-pressed={entry.id === genre}
              onClick={() => { setGenre(entry.id === genre ? null : entry.id); webApp.HapticFeedback?.selectionChanged(); }}>
              {entry.label}
            </button>
          ))}
        </div>
        <label className="ts-label" htmlFor="ts-idea">Your game idea</label>
        <textarea id="ts-idea" className="ts-textarea" rows={4} maxLength={1500} value={idea}
          placeholder="A ninja cat jumps between rooftops in a rainy neon city, collecting coins and avoiding drones…"
          onChange={event => setIdea(event.target.value)} />
        <div className="ts-ideas">
          {IDEAS.map(text => (
            <button key={text} type="button" onClick={() => setIdea(text)}>{text}</button>
          ))}
        </div>
        {error && <p className="ts-error" role="alert">{error}</p>}
        <button type="button" className="ts-btn ts-btn-primary ts-build" disabled={!ready || start.isPending} onClick={() => void build()}>
          {start.isPending ? "Starting…" : `Build game · ${BUILD_COST_CREDITS} credits`}
        </button>
        <p className="ts-hint">Takes about 3–6 minutes. If a build fails, the credits are refunded automatically.</p>
      </section>

      <section className="ts-games" aria-labelledby="ts-games-title">
        <h2 id="ts-games-title">Your games</h2>
        {projects.isLoading && <p className="ts-hint">Loading…</p>}
        {!projects.isLoading && games.length === 0 && <p className="ts-hint">No games yet — your first one is one idea away.</p>}
        <ul>
          {games.map(project => (
            <li key={project.id}>
              <button type="button" className="ts-game" onClick={() => onOpen(project.id)}>
                <span className="ts-game-name">{project.name}</span>
                <span className={`ts-chip ${project.publishedVersion ? "is-live" : ""}`}>{project.publishedVersion ? "Published" : "Draft"}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {session.referrals?.link && (
        <section className="ts-invite" aria-labelledby="ts-invite-title">
          <h2 id="ts-invite-title">Invite friends, earn credits</h2>
          <p className="ts-hint">
            You get {session.referrals.bonus} free credits for every friend who joins with your link and buys their first pack.
          </p>
          <button
            type="button"
            className="ts-btn ts-btn-primary"
            onClick={() => {
              const text = "I'm building my own games in Telegram with Amplify Studio. Try it:";
              webApp.HapticFeedback?.impactOccurred("light");
              webApp.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(session.referrals!.link!)}&text=${encodeURIComponent(text)}`);
            }}
          >
            Invite friends
          </button>
          <button
            type="button"
            className="ts-btn"
            onClick={async () => {
              const link = session.referrals!.link!;
              try { await navigator.clipboard.writeText(link); }
              catch {
                const ta = document.createElement("textarea");
                ta.value = link; ta.style.position = "fixed"; ta.style.opacity = "0";
                document.body.appendChild(ta); ta.select();
                try { document.execCommand("copy"); } catch { /* shown below for manual copy */ }
                ta.remove();
              }
              webApp.HapticFeedback?.notificationOccurred("success");
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2200);
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          <p className="ts-hint" style={{ wordBreak: "break-all", userSelect: "all" }}>{session.referrals.link}</p>
          <p className="ts-invite-stats">
            {session.referrals.invited} invited · {session.referrals.qualified} joined · {session.referrals.creditsEarned} credits earned
          </p>
        </section>
      )}
    </main>
  );
}

type HistoryRow = { id: number; kind: string; status: string; stage?: string | null; progress?: unknown; createdAt: string | Date };

function ProjectView({ projectId, webApp, session, onShortfall }: { projectId: number; webApp: WebApp; session: Session; onShortfall: () => void }) {
  const utils = trpc.useUtils();
  const project = trpc.projects.byId.useQuery({ id: projectId }, { retry: false });
  const [polling, setPolling] = useState(true);
  const history = trpc.projects.buildHistory.useQuery({ projectId }, { retry: false, refetchInterval: polling ? 2500 : false });
  const latest = useMemo(() => {
    const rows = (history.data ?? []) as unknown as HistoryRow[];
    return rows.reduce<HistoryRow | null>((best, row) => (!best || row.id > best.id ? row : best), null);
  }, [history.data]);
  const running = latest?.status === "running" || latest?.status === "queued";
  useEffect(() => { setPolling(running || !history.data); }, [running, history.data]);

  const bundle = trpc.projects.codeBundle.useQuery({ projectId }, { retry: false });
  const lastStatus = useRef<string | null>(null);
  useEffect(() => {
    const status = latest ? `${latest.id}:${latest.status}` : null;
    if (lastStatus.current && status !== lastStatus.current && latest && !running) {
      void utils.projects.codeBundle.invalidate({ projectId });
      void utils.projects.byId.invalidate({ id: projectId });
      void utils.credits.balance.invalidate();
      if (latest.status === "succeeded") webApp.HapticFeedback?.notificationOccurred("success");
      if (latest.status === "failed") webApp.HapticFeedback?.notificationOccurred("error");
    }
    lastStatus.current = status;
  }, [latest, running, projectId, utils, webApp]);

  const edit = trpc.projects.codeEdit.useMutation();
  const publish = trpc.projects.publish.useMutation();
  const [change, setChange] = useState("");
  const [runtimeError, setRuntimeError] = useState<CodeFrameRuntimeError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);

  const requestEdit = async (mode: "edit" | "fix") => {
    setNotice(null);
    try {
      await edit.mutateAsync(mode === "fix"
        ? { projectId, mode: "fix", fixKind: "runtime", request: `Fix this runtime error so the game runs: ${runtimeError?.message ?? "unknown error"}`.slice(0, 4000), stack: runtimeError?.stack?.slice(0, 4000) }
        : { projectId, mode: "edit", request: change.trim() });
      setChange("");
      setRuntimeError(null);
      setPolling(true);
      void utils.projects.buildHistory.invalidate({ projectId });
      void utils.credits.balance.invalidate();
    } catch (err) {
      const message = friendlyError(err);
      if (message === "shortfall") onShortfall();
      else setNotice(message);
    }
  };

  const share = useCallback(async (slug: string) => {
    const config = await fetch(`/api/telegram/config?slug=${encodeURIComponent(slug)}`).then(r => r.json()).catch(() => ({})) as { gameLink?: string };
    const link = config.gameLink ?? `${window.location.origin}/share/${slug}`;
    const name = project.data?.name ?? "my game";
    webApp.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`I built "${name}" with Amplify Game Studio — play it here:`)}`);
  }, [project.data?.name, webApp]);

  const doPublish = async () => {
    setNotice(null);
    try {
      const result = await publish.mutateAsync({ projectId });
      void utils.projects.byId.invalidate({ id: projectId });
      void utils.projects.list.invalidate();
      webApp.HapticFeedback?.notificationOccurred("success");
      const slug = (result as { project?: { publicSlug?: string | null } }).project?.publicSlug;
      setNotice(slug ? "Published! Share it with your friends." : "Published.");
    } catch {
      setNotice("Publishing failed. Please try again.");
    }
  };

  const progress = (latest?.progress ?? null) as { phase?: string; qa?: { ran?: boolean } } | null;
  const phase = progress?.qa?.ran ? "Playtesting" : PHASE_LABEL[progress?.phase ?? ""] ?? (latest?.stage === "queued" ? "Waiting for a builder" : "Getting started");
  const code = bundle.data && bundle.data.kind === "code" && bundle.data.bundle ? bundle.data : null;
  const slug = project.data?.publicSlug ?? null;
  const published = Boolean(project.data?.publishedVersion);
  const outdated = published && project.data && project.data.publishedVersion !== project.data.currentVersion;

  return (
    <main className="ts-main ts-project">
      <h1 className="ts-project-name">{project.data?.name ?? "Your game"}</h1>
      {running && (
        <section className="ts-progress" aria-live="polite">
          <div className="loading-orbit" />
          <div>
            <strong>{phase}…</strong>
            <p>{latest?.kind === "create" ? "Your game is being built. This takes a few minutes — you can leave and come back." : "Applying your change…"}</p>
          </div>
        </section>
      )}
      {!running && latest?.status === "failed" && (
        <p className="ts-error" role="alert">
          {/budget-cap/.test(String((latest as { error?: unknown }).error ?? ""))
            ? "That idea was too big for one build, so we stopped it and refunded your credits. Try a smaller version — one core mechanic and a single level."
            : "The last build failed and its credits were refunded. Try describing the change a little differently."}
        </p>
      )}
      {code && (
        <section className="ts-play" aria-label="Play">
          <CodeFrame
            key={`${code.version}-${frameKey}`}
            bundle={code.bundle as string}
            css={code.css ?? ""}
            title={project.data?.name ?? "Game"}
            onSubmit={async () => ({ ok: true })}
            onList={async () => ({ ok: true, entries: [] })}
            onRuntimeError={error => setRuntimeError(prev => prev ?? error)}
            appKey={`p${projectId}`}
            className="code-frame ts-frame"
          />
          <div className="ts-play-bar">
            <button type="button" className="ts-btn" onClick={() => { setRuntimeError(null); setFrameKey(key => key + 1); }}>Restart</button>
            {published && slug
              ? <button type="button" className="ts-btn ts-btn-primary" onClick={() => void share(slug)}>Share</button>
              : <button type="button" className="ts-btn ts-btn-primary" disabled={publish.isPending || running} onClick={() => void doPublish()}>{publish.isPending ? "Publishing…" : "Publish"}</button>}
          </div>
          {outdated && !running && (
            <button type="button" className="ts-link" disabled={publish.isPending} onClick={() => void doPublish()}>Publish the latest version</button>
          )}
        </section>
      )}
      {runtimeError && !running && (
        <section className="ts-fix" role="alert">
          <p><strong>The game hit an error.</strong> Amplify can fix it for free.</p>
          <button type="button" className="ts-btn ts-btn-primary" disabled={edit.isPending} onClick={() => void requestEdit("fix")}>Fix automatically</button>
        </section>
      )}
      {code && !running && (
        <section className="ts-change" aria-label="Change the game">
          <label className="ts-label" htmlFor="ts-change">Change something</label>
          <textarea id="ts-change" className="ts-textarea" rows={3} maxLength={1500} value={change}
            placeholder="Make the jumps floatier, add a double jump and a boss at the end…"
            onChange={event => setChange(event.target.value)} />
          <button type="button" className="ts-btn ts-btn-primary" disabled={change.trim().length < 6 || edit.isPending} onClick={() => void requestEdit("edit")}>
            {edit.isPending ? "Starting…" : `Apply change · ${BUILD_COST_CREDITS} credits`}
          </button>
        </section>
      )}
      {notice && <p className="ts-notice" role="status">{notice}</p>}
      {session.botUsername && published && slug && (
        <p className="ts-foot">Players open it at t.me/{session.botUsername}?startapp={slug}</p>
      )}
    </main>
  );
}

function CreditShop({ packs, webApp, onClose }: { packs: Pack[]; webApp: WebApp; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const buy = async (pack: Pack) => {
    setBusy(pack.id);
    setMessage(null);
    const app = telegramWebApp() ?? webApp;
    const invoice = await postJson("/api/telegram/studio/invoice", { pack: pack.id, initData: app.initData });
    if (invoice.ok !== true || typeof invoice.link !== "string") {
      setBusy(null);
      setMessage(typeof invoice.error === "string" ? invoice.error : "Could not start the payment.");
      return;
    }
    const outcome = await new Promise<"paid" | "cancelled" | "failed" | "pending">(resolve => {
      try { app.openInvoice(invoice.link as string, resolve); } catch { resolve("failed"); }
    });
    if (outcome !== "paid") {
      setBusy(null);
      if (outcome === "failed") setMessage("The payment did not go through.");
      return;
    }
    for (let attempt = 0; attempt < 14; attempt++) {
      const state = await postJson("/api/telegram/studio/purchase", { purchaseId: invoice.purchaseId, initData: app.initData });
      if (state.status === "paid") {
        app.HapticFeedback?.notificationOccurred("success");
        await utils.credits.balance.invalidate();
        setBusy(null);
        setMessage(`${pack.credits} credits added. Happy building!`);
        return;
      }
      if (state.status === "refunded" || state.status === "failed") break;
      await sleep(attempt < 4 ? 800 : 1600);
    }
    setBusy(null);
    setMessage("Payment received — your credits will appear in a moment.");
    void utils.credits.balance.invalidate();
  };

  return (
    <div className="ts-sheet-backdrop" role="presentation" onClick={onClose}>
      <section className="ts-sheet" role="dialog" aria-modal="true" aria-labelledby="ts-shop-title" onClick={event => event.stopPropagation()}>
        <div className="ts-sheet-head">
          <h2 id="ts-shop-title">Get credits</h2>
          <button type="button" className="ts-back" onClick={onClose} aria-label="Close">×</button>
        </div>
        <p className="ts-hint">One game build or change = {BUILD_COST_CREDITS} credits. Automatic error fixes are free. Paid with Telegram Stars.</p>
        <ul className="ts-packs">
          {packs.map(pack => (
            <li key={pack.id}>
              <button type="button" className="ts-pack" disabled={busy !== null} onClick={() => void buy(pack)}>
                <span className="ts-pack-main">
                  <strong>{pack.title}</strong>
                  <span>{pack.credits} credits · {pack.games === 1 ? "1 game" : `${pack.games} games`}</span>
                </span>
                <span className="ts-pack-price">{busy === pack.id ? "…" : `⭐ ${pack.stars}`}</span>
              </button>
            </li>
          ))}
        </ul>
        {message && <p className="ts-notice" role="status">{message}</p>}
      </section>
    </div>
  );
}
