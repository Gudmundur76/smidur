import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Link, Route, Router, Switch, useLocation, useParams } from "wouter";
import { ArrowLeft, Check, Copy, ExternalLink, Loader2, LogOut, Rocket, Sparkles } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { startLogin } from "@/const";
import { CodeFrame, type CodeFrameList, type CodeFrameSubmit } from "@/components/code/CodeFrame";
import { toEntityData } from "@shared/entityData";
import PublishedPreview from "@/pages/PublishedPreview";
import { creditsForChoice } from "@shared/aiModels";
import { formatWlMessage, type WlMessageKey } from "@shared/whiteLabelMessages";
import type { PublicTenant, WlEngine } from "@shared/whiteLabel";
import type { TenantMode } from "./tenantEnv";
import "./tenant.css";

type TenantView = PublicTenant & { status: string; salesEnabled: boolean };
type T = (key: WlMessageKey, vars?: Record<string, string | number>) => string;

const AMPLIFY_ORIGIN = "https://amplify.is";
const GAME_LOOKS = ["auto", "2d-pixel", "2d-painted", "2d-vector", "3d"] as const;
type Look = (typeof GAME_LOOKS)[number];

function useT(tenant: TenantView): T {
  return useMemo(() => (key, vars) => formatWlMessage(tenant.messages[key] ?? key, vars), [tenant.messages]);
}

function brandStyle(tenant: TenantView): CSSProperties {
  const b = tenant.branding;
  return {
    "--wl-primary": b.primary,
    "--wl-bg": b.background,
    "--wl-surface": b.surface,
    "--wl-text": b.text,
    "--wl-display": `"${b.displayFont}", Georgia, "Times New Roman", serif`,
  } as CSSProperties;
}

/** Signs in on Amplify's own host; partner domains go through the one-time handoff page. */
function signIn(tenant: TenantView) {
  if (tenant.basePath) {
    startLogin(`${window.location.pathname}${window.location.search}`);
    return;
  }
  const target = `${AMPLIFY_ORIGIN}/w/${tenant.slug}/signin?return=${encodeURIComponent(window.location.href)}`;
  window.location.assign(target);
}

export default function TenantApp({ mode }: { mode: Exclude<TenantMode, null> }) {
  const current = trpc.whiteLabel.current.useQuery(undefined, { retry: 1, staleTime: 60_000 });
  const tenant = current.data;

  useEffect(() => {
    if (!tenant) return;
    document.documentElement.lang = tenant.locale;
    document.title = `${tenant.branding.name} — ${tenant.branding.tagline}`;
  }, [tenant]);

  if (current.isLoading) {
    return <div className="wl-shell wl-center"><Loader2 className="spin" size={20} /></div>;
  }
  if (!tenant) {
    return (
      <div className="wl-shell wl-center">
        <div className="wl-missing">
          <h1>Builder not found</h1>
          <p>This address is not connected to an active builder.</p>
          <a href={AMPLIFY_ORIGIN}>amplify.is</a>
        </div>
      </div>
    );
  }
  return (
    <Router base={mode.basePath}>
      <TenantShell tenant={tenant}>
        <Switch>
          <Route path="/"><TenantHome tenant={tenant} /></Route>
          <Route path="/p/:id"><TenantProject tenant={tenant} /></Route>
          <Route path="/credits"><TenantCredits tenant={tenant} /></Route>
          <Route path="/signin"><TenantSignin tenant={tenant} /></Route>
          <Route path="/share/:slug"><PublishedPreview /></Route>
          <Route><TenantHome tenant={tenant} /></Route>
        </Switch>
      </TenantShell>
    </Router>
  );
}

function TenantShell({ tenant, children }: { tenant: TenantView; children: ReactNode }) {
  const t = useT(tenant);
  const me = trpc.auth.me.useQuery(undefined, { retry: false });
  const balance = trpc.credits.balance.useQuery(undefined, { enabled: Boolean(me.data), retry: false });
  const utils = trpc.useUtils();
  const logout = trpc.auth.logout.useMutation({ onSuccess: () => utils.invalidate() });
  const [location] = useLocation();
  const fullBleed = location.startsWith("/share/");
  if (fullBleed) return <>{children}</>;
  const credits = typeof balance.data === "number" ? balance.data : (balance.data as { balance?: number } | undefined)?.balance;
  return (
    <div className="wl-shell" style={brandStyle(tenant)}>
      <header className="wl-header">
        <Link href="/" className="wl-brand">
          {tenant.branding.logoUrl ? <img src={tenant.branding.logoUrl} alt="" /> : <span className="wl-mark" aria-hidden>{tenant.branding.name.slice(0, 1)}</span>}
          <span>{tenant.branding.name}</span>
        </Link>
        <nav className="wl-nav" aria-label="Main">
          {me.data && <Link href="/">{t("nav.projects")}</Link>}
          {me.data && <Link href="/credits">{t("nav.credits")}</Link>}
          {me.data && typeof credits === "number" && <span className="wl-balance">{t("nav.balance", { count: credits })}</span>}
          {me.data
            ? <button type="button" className="wl-ghost" onClick={() => logout.mutate()} aria-label={t("nav.signOut")}><LogOut size={15} /></button>
            : <button type="button" className="wl-primary" onClick={() => signIn(tenant)}>{t("nav.signIn")}</button>}
        </nav>
      </header>
      {tenant.status === "trial" && <div className="wl-trial">Preview mode — this builder is being set up.</div>}
      <main className="wl-main">{children}</main>
      <footer className="wl-footer">
        <span>© {new Date().getFullYear()} {tenant.branding.name}</span>
        {tenant.branding.supportEmail && <a href={`mailto:${tenant.branding.supportEmail}`}>{t("footer.support")}</a>}
        {tenant.showBadge && <a href={AMPLIFY_ORIGIN} rel="noopener" className="wl-badge">{t("footer.powered")}</a>}
      </footer>
    </div>
  );
}

function engineLabel(t: T, engine: WlEngine) {
  return t(`engine.${engine}` as WlMessageKey);
}

function TenantHome({ tenant }: { tenant: TenantView }) {
  const t = useT(tenant);
  const [, setLocation] = useLocation();
  const me = trpc.auth.me.useQuery(undefined, { retry: false });
  const projects = trpc.projects.list.useQuery(undefined, { enabled: Boolean(me.data), retry: false });
  const [engine, setEngine] = useState<WlEngine>(tenant.engines[0]);
  const [prompt, setPrompt] = useState("");
  const [look, setLook] = useState<Look>("auto");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const cost = creditsForChoice("auto");
  const start = trpc.projects.start.useMutation({
    onSuccess: result => {
      setRequestId(crypto.randomUUID());
      setLocation(`/p/${result.projectId}`);
    },
    onError: err => {
      const code = err.data?.code;
      if (code === "UNAUTHORIZED") setError(t("error.signIn"));
      else if (code === "FORBIDDEN") setError(t("error.engine"));
      else if (/credit|inneign/i.test(err.message) || code === "PAYMENT_REQUIRED") setError(t("error.credits"));
      else setError(t("error.generic"));
    },
  });
  const submit = () => {
    setError("");
    if (!me.data) {
      signIn(tenant);
      return;
    }
    if (prompt.trim().length < 12) {
      setError(t("composer.tooShort"));
      return;
    }
    const text = engine === "app" ? `Web application (app): ${prompt.trim()}` : prompt.trim();
    start.mutate({
      prompt: text,
      idempotencyKey: requestId,
      game: engine === "game",
      ...(engine === "game" && look !== "auto" ? { look } : {}),
    });
  };
  return (
    <>
      <section className="wl-hero">
        <p className="wl-eyebrow"><Sparkles size={13} /> {t("home.eyebrow")}</p>
        <h1>{tenant.branding.tagline}</h1>
        <div className="wl-composer">
          {tenant.engines.length > 1 && (
            <div className="wl-tabs" role="tablist">
              {tenant.engines.map(item => (
                <button key={item} type="button" role="tab" aria-selected={engine === item} className={engine === item ? "on" : ""} onClick={() => setEngine(item)}>
                  {engineLabel(t, item)}
                </button>
              ))}
            </div>
          )}
          <textarea
            value={prompt}
            onChange={event => setPrompt(event.target.value)}
            placeholder={t(`composer.placeholder.${engine}` as WlMessageKey)}
            rows={5}
            maxLength={4000}
            aria-label={t(`composer.placeholder.${engine}` as WlMessageKey)}
          />
          {engine === "game" && (
            <div className="wl-look">
              <span>{t("composer.look")}</span>
              {GAME_LOOKS.map(item => (
                <button key={item} type="button" className={look === item ? "on" : ""} onClick={() => setLook(item)}>
                  {item === "auto" ? "Auto" : t(`composer.look.${item}` as WlMessageKey)}
                </button>
              ))}
            </div>
          )}
          <div className="wl-composer-foot">
            <span className="wl-muted">{engine === "game" ? t("composer.gameNote") : me.data ? t("composer.cost", { count: cost }) : t("home.signInToBuild")}</span>
            <button type="button" className="wl-primary" onClick={submit} disabled={start.isPending}>
              {start.isPending ? <><Loader2 size={15} className="spin" /> {t("composer.building")}</> : <><Rocket size={15} /> {t("composer.build")}</>}
            </button>
          </div>
          {error && <p className="wl-error" role="alert">{error}{error === t("error.credits") && <> <Link href="/credits">{t("credits.buy")}</Link></>}</p>}
        </div>
      </section>
      {me.data && (
        <section className="wl-projects" aria-labelledby="wl-projects-title">
          <h2 id="wl-projects-title">{t("projects.title")}</h2>
          {projects.data && projects.data.length === 0 && <p className="wl-muted">{t("projects.empty")}</p>}
          <div className="wl-grid">
            {(projects.data ?? []).map(project => (
              <Link key={project.id} href={`/p/${project.id}`} className="wl-card">
                <strong>{project.name}</strong>
                <span className="wl-muted">{project.publicSlug ? t("status.published") : project.status === "ready" ? t("status.ready") : t("status.draft")}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function stageLabel(t: T, stage: string | null | undefined) {
  const known = ["queued", "planning", "designing", "generating", "compiling", "fixing"];
  return known.includes(stage ?? "") ? t(`stage.${stage}` as WlMessageKey) : t("stage.default");
}

function TenantProject({ tenant }: { tenant: TenantView }) {
  const t = useT(tenant);
  const params = useParams<{ id: string }>();
  const projectId = Number(params.id);
  const valid = Number.isInteger(projectId) && projectId > 0;
  const utils = trpc.useUtils();
  const project = trpc.projects.byId.useQuery({ id: projectId }, { enabled: valid, retry: false });
  const build = trpc.projects.buildStatus.useQuery({ projectId }, {
    enabled: valid,
    refetchInterval: query => (query.state.data?.status === "running" ? 3000 : false),
  });
  const running = build.data?.status === "running";
  const hasCode = Boolean(project.data?.currentVersion) || build.data?.status === "succeeded";
  const bundle = trpc.projects.codeBundle.useQuery({ projectId }, { enabled: valid && !running && hasCode, retry: false, staleTime: 60_000 });
  const [change, setChange] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (build.data?.status === "succeeded") {
      void utils.projects.byId.invalidate({ id: projectId });
      void utils.projects.codeBundle.invalidate({ projectId });
      void utils.credits.balance.invalidate();
    }
  }, [build.data?.status, build.data?.id, projectId, utils]);

  const edit = trpc.projects.codeEdit.useMutation({
    onSuccess: () => {
      setChange("");
      setNotice(t("project.changeSent"));
      void build.refetch();
    },
    onError: err => setNotice(/credit|inneign/i.test(err.message) ? t("error.credits") : t("error.generic")),
  });
  const retry = trpc.projects.codeBuild.useMutation({ onSuccess: () => void build.refetch(), onError: () => setNotice(t("error.generic")) });
  const publish = trpc.projects.publish.useMutation({ onSuccess: () => void utils.projects.byId.invalidate({ id: projectId }), onError: () => setNotice(t("error.generic")) });
  const unpublish = trpc.projects.unpublish.useMutation({ onSuccess: () => void utils.projects.byId.invalidate({ id: projectId }) });
  const createRecord = trpc.entities.create.useMutation();
  const onSubmit: CodeFrameSubmit = async (entityId, record) => {
    try {
      await createRecord.mutateAsync({ projectId, entityId, data: toEntityData(record) });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : t("error.generic") };
    }
  };
  const onList: CodeFrameList = async entityId => {
    try {
      const result = await utils.entities.publicList.fetch({ projectId, entityId });
      return { ok: true, entries: result.entries };
    } catch {
      return { ok: false, error: t("error.generic") };
    }
  };

  if (!valid || project.error) {
    return <p className="wl-muted">{t("error.generic")} <Link href="/">{t("project.back")}</Link></p>;
  }
  const data = project.data;
  const liveUrl = data?.publicSlug ? `${tenant.basePath ? AMPLIFY_ORIGIN : window.location.origin}/share/${data.publicSlug}` : null;
  return (
    <section className="wl-project">
      <div className="wl-project-head">
        <Link href="/" className="wl-back"><ArrowLeft size={15} /> {t("project.back")}</Link>
        <h1>{data?.name ?? "…"}</h1>
        <div className="wl-actions">
          {liveUrl && (
            <>
              <a href={liveUrl} target="_blank" rel="noopener" className="wl-ghost"><ExternalLink size={14} /> {t("project.fullscreen")}</a>
              <button type="button" className="wl-ghost" onClick={() => { void navigator.clipboard?.writeText(liveUrl); setCopied(true); setTimeout(() => setCopied(false), 1800); }}>
                {copied ? <><Check size={14} /> {t("project.copied")}</> : <><Copy size={14} /> {t("project.copyLink")}</>}
              </button>
              <button type="button" className="wl-ghost" onClick={() => unpublish.mutate({ projectId })} disabled={unpublish.isPending}>{t("project.unpublish")}</button>
            </>
          )}
          {!liveUrl && <button type="button" className="wl-primary" onClick={() => publish.mutate({ projectId })} disabled={!bundle.data?.bundle || running || publish.isPending}>{t("project.publish")}</button>}
        </div>
      </div>
      {liveUrl && <p className="wl-live">{t("project.publishedAt")} <a href={liveUrl} target="_blank" rel="noopener">{liveUrl.replace(/^https:\/\//, "")}</a></p>}
      <div className="wl-stage">
        {running ? (
          <div className="wl-building">
            <Loader2 size={22} className="spin" />
            <h2>{t("project.buildingTitle")}</h2>
            <p>{stageLabel(t, build.data?.stage)}</p>
            <p className="wl-muted">{t("project.buildingBody")}</p>
          </div>
        ) : build.data?.status === "failed" && !bundle.data?.bundle ? (
          <div className="wl-building">
            <p>{t("project.failed")}</p>
            <button type="button" className="wl-primary" onClick={() => retry.mutate({ projectId })} disabled={retry.isPending}>{t("project.retry")}</button>
          </div>
        ) : bundle.data?.bundle ? (
          <CodeFrame bundle={bundle.data.bundle} css={bundle.data.css ?? ""} title={data?.name ?? tenant.branding.name} appKey={`p${projectId}`} onSubmit={onSubmit} onList={onList} />
        ) : (
          <div className="wl-building">{bundle.isLoading ? <Loader2 size={18} className="spin" /> : <p className="wl-muted">{t("project.noPreview")}</p>}</div>
        )}
      </div>
      <form
        className="wl-change"
        onSubmit={event => {
          event.preventDefault();
          if (change.trim().length < 3) return;
          setNotice("");
          edit.mutate({ projectId, mode: "edit", request: change.trim() });
        }}
      >
        <label htmlFor="wl-change">{t("project.changeTitle")}</label>
        <textarea id="wl-change" rows={3} maxLength={4000} value={change} onChange={event => setChange(event.target.value)} placeholder={t("project.changePlaceholder")} disabled={running} />
        <div className="wl-composer-foot">
          <span className="wl-muted" role="status">{notice}</span>
          <button type="submit" className="wl-primary" disabled={running || edit.isPending || change.trim().length < 3}>{edit.isPending ? <Loader2 size={15} className="spin" /> : null} {t("project.changeSend")}</button>
        </div>
      </form>
    </section>
  );
}

function formatMoney(amount: number, currency: string, locale: string) {
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: currency === "isk" ? 0 : 2 }).format(amount);
  } catch {
    return `${amount} ${currency.toUpperCase()}`;
  }
}

function TenantCredits({ tenant }: { tenant: TenantView }) {
  const t = useT(tenant);
  const me = trpc.auth.me.useQuery(undefined, { retry: false });
  const balance = trpc.credits.balance.useQuery(undefined, { enabled: Boolean(me.data), retry: false });
  const purchases = trpc.billing.purchases.useQuery(undefined, { enabled: Boolean(me.data), retry: false });
  const utils = trpc.useUtils();
  const [notice, setNotice] = useState("");
  const checkout = trpc.whiteLabel.checkout.useMutation({
    onSuccess: result => { if (result?.url) window.location.assign(result.url); },
    onError: err => setNotice(err.data?.code === "PRECONDITION_FAILED" ? t("credits.notConfigured") : t("error.generic")),
  });
  const confirm = trpc.billing.confirm.useMutation({
    onSuccess: () => { setNotice(t("credits.success")); void utils.credits.balance.invalidate(); void utils.billing.purchases.invalidate(); },
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("purchase");
    if (params.get("cancelled")) setNotice(t("credits.cancelled"));
    if (sessionId && me.data) confirm.mutate({ sessionId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.data]);
  if (!me.data) {
    return (
      <section className="wl-hero">
        <h1>{t("credits.title")}</h1>
        <button type="button" className="wl-primary" onClick={() => signIn(tenant)}>{t("nav.signIn")}</button>
      </section>
    );
  }
  const credits = typeof balance.data === "number" ? balance.data : (balance.data as { balance?: number } | undefined)?.balance ?? 0;
  const origin = window.location.origin;
  return (
    <section className="wl-credits">
      <h1>{t("credits.title")}</h1>
      <p className="wl-muted">{t("credits.explain", { count: creditsForChoice("auto") })}</p>
      <p className="wl-balance-big"><span>{t("credits.balance")}</span> {t("credits.amount", { count: credits })}</p>
      {notice && <p className="wl-notice" role="status">{notice}</p>}
      {!tenant.salesEnabled && <p className="wl-muted">{t("credits.notConfigured")}</p>}
      <div className="wl-grid">
        {tenant.packs.map(pack => (
          <div key={pack.id} className={`wl-card wl-pack${pack.highlight ? " hi" : ""}`}>
            {pack.highlight && <span className="wl-pill">{t("credits.popular")}</span>}
            <strong>{pack.name}</strong>
            <span className="wl-pack-credits">{t("credits.amount", { count: pack.credits })}</span>
            <span className="wl-price">{formatMoney(pack.price, tenant.currency, tenant.locale)}</span>
            <button type="button" className="wl-primary" disabled={!tenant.salesEnabled || checkout.isPending} onClick={() => checkout.mutate({ packId: pack.id, returnOrigin: origin })}>{t("credits.buy")}</button>
          </div>
        ))}
      </div>
      <h2>{t("credits.history")}</h2>
      {(purchases.data ?? []).length === 0 ? <p className="wl-muted">{t("credits.noHistory")}</p> : (
        <ul className="wl-history">
          {(purchases.data ?? []).map(row => (
            <li key={row.id}>
              <span>{new Date(row.createdAt).toLocaleDateString(tenant.locale)}</span>
              <span>{t("credits.amount", { count: row.credits })}</span>
              <span>{t(`credits.${row.status}` as WlMessageKey)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** amplify.is/w/<slug>/signin?return=<partner URL>: sign in on Amplify, then hand off to the partner domain. */
function TenantSignin({ tenant }: { tenant: TenantView }) {
  const t = useT(tenant);
  const me = trpc.auth.me.useQuery(undefined, { retry: false });
  const [failed, setFailed] = useState(false);
  const handoff = trpc.whiteLabel.handoff.useMutation({
    onSuccess: result => window.location.replace(result.url),
    onError: () => setFailed(true),
  });
  const returnUrl = new URLSearchParams(window.location.search).get("return") ?? "";
  useEffect(() => {
    if (me.isLoading || handoff.isPending || handoff.isSuccess || failed) return;
    if (!me.data) {
      startLogin(`${window.location.pathname}${window.location.search}`);
      return;
    }
    if (!returnUrl) {
      window.location.replace(`${tenant.basePath}/`);
      return;
    }
    handoff.mutate({ slug: tenant.slug, returnUrl });
  }, [me.isLoading, me.data, returnUrl, tenant.slug, tenant.basePath, handoff, failed]);
  return (
    <section className="wl-hero wl-center">
      {failed ? <p className="wl-error">{t("error.generic")}</p> : <Loader2 size={20} className="spin" />}
    </section>
  );
}
