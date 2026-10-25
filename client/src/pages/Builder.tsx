import { decodeSelectionRequest, type ElementSelection } from "@shared/elementSelection";
import { parseSiteFixBase, pickSiteFixWinner, siteFixPickNotice, shouldAutoFixSite, siteFixCritique, siteReviewItems, siteReviewNeedsFix, type SiteFixBase, type SiteReviewResult } from "@shared/siteReview";
import { useAuth } from "@/_core/hooks/useAuth";
import { BuilderChat } from "@/components/builder/BuilderChat";
import { BuilderPreview } from "@/components/builder/BuilderPreview";
import { CandidateProbe, type CandidateShots } from "@/components/builder/CandidateProbe";
import { CodeWorkbench, type WorkbenchFile, type WorkbenchSaveResult } from "@/components/builder/CodeWorkbench";
import { DesignPanel } from "@/components/builder/DesignPanel";
import { ExportPanel } from "@/components/builder/ExportPanel";
import { ConnectAiPanel } from "@/components/builder/ConnectAiPanel";
import { AdsPanel } from "@/pages/PlayableAds";
import { GitHubPanel } from "@/components/builder/GitHubPanel";
import type { BuilderBuild } from "@/components/builder/types";
import type { CodeFramePlaytestReport, CodeFrameRuntimeError, CodeFrameScreenshot, CodeFrameSubmit } from "@/components/code/CodeFrame";
import { trpc } from "@/lib/trpc";
import { useModelChoice } from "@/lib/modelChoice";
import { canonicalOrigin } from "@shared/canonicalHost";
import { AUTO_FIX_NOTICE, decideAutoFix } from "@shared/selfCheck";
import { wantsGame } from "@shared/games";
import { suggestSlug, validateSlug } from "@shared/slug";
import { toEntityData } from "@shared/entityData";
import { ArrowLeft, BarChart3, Check, Download, Code2, Copy, ExternalLink, Eye, Github, LayoutGrid, Loader2, Megaphone, MessageSquare, PlayCircle, Palette, Pencil, Plug, Rocket, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { usePostizReturnNotice } from "@/components/social/SocialShareDialog";
import { LangSwitch, useT } from "@/lib/i18n";
import { track } from "@/lib/track";

type View = "preview" | "code" | "design" | "export" | "github" | "ads" | "connect";
type MobilePane = "chat" | "canvas";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function Builder() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const auth = useAuth({ redirectOnUnauthenticated: true });
  const projectId = Number(id);
  const validId = Number.isInteger(projectId) && projectId > 0;
  const utils = trpc.useUtils();
  usePostizReturnNotice();
  const { choice: modelChoice, credits: modelCredits } = useModelChoice();

  const [view, setView] = useState<View>("preview");
  const [mobilePane, setMobilePane] = useState<MobilePane>("canvas");
  // Phase 70: "Velja hluta" — element picked in the preview, attached to the next chat edit.
  const [inspecting, setInspecting] = useState(false);
  const [selection, setSelection] = useState<ElementSelection | null>(null);
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const [runtimeError, setRuntimeError] = useState<CodeFrameRuntimeError | null>(null);
  const [sendError, setSendError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  // The code workbench stays mounted once opened, so switching to the preview never drops unsaved edits.
  const [codeOpened, setCodeOpened] = useState(false);
  useEffect(() => {
    if (view === "code") setCodeOpened(true);
  }, [view]);

  const projectQuery = trpc.projects.byId.useQuery({ id: projectId }, { enabled: validId && Boolean(auth.user), retry: false });
  const versionsQuery = trpc.projects.versions.useQuery({ projectId }, { enabled: validId && Boolean(auth.user), retry: false });
  const historyQuery = trpc.projects.buildHistory.useQuery(
    { projectId },
    {
      enabled: validId && Boolean(auth.user),
      retry: false,
      refetchInterval: query => (query.state.data?.some(build => build.status === "running") ? 1500 : false),
    },
  );
  const builds = historyQuery.data ?? [];
  const runningBuild = builds.find(build => build.status === "running") ?? null;
  const running = Boolean(runningBuild);

  const project = projectQuery.data;
  const canEdit = project?.accessRole === "owner" || project?.accessRole === "editor";
  const versions = versionsQuery.data ?? [];
  const codeVersions = useMemo(() => versions.filter(version => version.kind === "code"), [versions]);
  const currentVersion = project?.currentVersion;
  const currentIsCode = versions.some(version => version.version === currentVersion && version.kind === "code");
  const shownVersion = viewVersion ?? (currentIsCode ? currentVersion : undefined);
  const viewingOld = viewVersion !== null && viewVersion !== currentVersion;
  const hasCode = codeVersions.length > 0;

  const bundleQuery = trpc.projects.codeBundle.useQuery(
    { projectId, version: shownVersion },
    { enabled: validId && Boolean(shownVersion), retry: false, staleTime: 60_000 },
  );
  const sourceQuery = trpc.projects.codeSource.useQuery(
    { projectId, version: shownVersion },
    { enabled: validId && Boolean(shownVersion) && canEdit && codeOpened, retry: false, staleTime: 60_000 },
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([
      projectQuery.refetch(),
      versionsQuery.refetch(),
      historyQuery.refetch(),
      utils.projects.codeBundle.invalidate({ projectId }),
      utils.projects.codeSource.invalidate({ projectId }),
      utils.credits.balance.invalidate(),
    ]);
  }, [projectQuery, versionsQuery, historyQuery, utils, projectId]);

  // When a running build finishes, load the new version (or the refund) everywhere.
  const previousRunning = useRef<{ id: number; running: boolean } | null>(null);
  useEffect(() => {
    const last = builds[builds.length - 1];
    if (!last) return;
    const previous = previousRunning.current;
    const isRunning = last.status === "running";
    previousRunning.current = { id: last.id, running: isRunning };
    if (!previous || previous.id !== last.id || !previous.running || isRunning) return;
    if (last.status === "succeeded") {
      setViewVersion(null);
      setRuntimeError(null);
      setNotice(last.resultVersion ? t(`Útgáfa ${last.resultVersion} er tilbúin.`, `Version ${last.resultVersion} is ready.`) : t("Útgáfan er tilbúin.", "The version is ready."));
    }
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [builds[builds.length - 1]?.id, builds[builds.length - 1]?.status]);

  // A build first seen as finished (e.g. on reload) whose version is not loaded yet: refresh once per build.
  const reconciled = useRef(new Set<number>());
  const lastBuild = builds[builds.length - 1];
  useEffect(() => {
    if (!lastBuild || lastBuild.status !== "succeeded" || !lastBuild.resultVersion) return;
    if (versionsQuery.isFetching || !versionsQuery.data) return;
    if (versionsQuery.data.some(version => version.version === lastBuild.resultVersion)) return;
    if (reconciled.current.has(lastBuild.id)) return;
    reconciled.current.add(lastBuild.id);
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastBuild?.id, lastBuild?.status, lastBuild?.resultVersion, versionsQuery.data, versionsQuery.isFetching]);

  // Leaving the page with unsaved source asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const guardLeave = (event: { preventDefault: () => void }) => {
    if (dirty && !window.confirm(t("Óvistaðar kóðabreytingar tapast ef þú ferð af síðunni. Halda áfram?", "Unsaved code changes will be lost if you leave the page. Continue?"))) event.preventDefault();
  };

  // Phase 49 self-check: track when the shown version's frame mounted and how many
  // automatic fix attempts it has used, so boot errors can be fixed without user action.
  const frameMountedAt = useRef(0);
  const autoFixAttempts = useRef(new Map<number, number>());
  // Phase 74: the hidden 390px probe frame reports its screenshot here; the desktop review waits for it.
  const mobileShot = useRef<{ image?: string; done: boolean; waiters: Array<() => void> }>({ done: false, waiters: [] });
  const [mobileWaiting, setMobileWaiting] = useState(false);
  useEffect(() => {
    setRuntimeError(null);
    frameMountedAt.current = Date.now();
    const previous = mobileShot.current;
    mobileShot.current = { done: false, waiters: [] };
    previous.waiters.forEach(resolve => resolve());
  }, [shownVersion]);
  const handleMobileScreenshot = (shot: CodeFrameScreenshot) => {
    const current = mobileShot.current;
    if (current.done) return;
    current.done = true;
    if (shot.ok && shot.image) current.image = shot.image;
    current.waiters.splice(0).forEach(resolve => resolve());
  };
  const waitForMobileShot = (ms: number) => {
    const current = mobileShot.current;
    if (current.done) return Promise.resolve(current.image);
    return new Promise<string | undefined>(resolve => {
      const timer = window.setTimeout(() => resolve(current.image), ms);
      current.waiters.push(() => { window.clearTimeout(timer); resolve(current.image); });
    });
  };
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const codeEdit = trpc.projects.codeEdit.useMutation();
  const visualReview = trpc.projects.visualReview.useMutation();
  const codeBuild = trpc.projects.codeBuild.useMutation();
  const codeSave = trpc.projects.codeSave.useMutation();
  const rollback = trpc.projects.rollback.useMutation();
  const createRecord = trpc.entities.create.useMutation();
  const publish = trpc.projects.publish.useMutation({ onSuccess: () => { track("publish"); void projectQuery.refetch(); } });
  const unpublish = trpc.projects.unpublish.useMutation({ onSuccess: () => void projectQuery.refetch() });
  const setSlug = trpc.projects.setSlug.useMutation({ onSuccess: () => { setSlugDraft(null); void projectQuery.refetch(); } });

  const sendEdit = async (request: string) => {
    if (!project) return false;
    setSendError("");
    try {
      await codeEdit.mutateAsync({ projectId: project.id, mode: "edit", request, modelChoice, ...(selection ? { selection } : {}) });
      setSelection(null);
      setViewVersion(null);
      setRuntimeError(null);
      await historyQuery.refetch();
      void utils.credits.balance.invalidate();
      return true;
    } catch (error) {
      setSendError(errorMessage(error, t("Ekki tókst að senda beiðnina.", "Could not send the request.")));
      return false;
    }
  };

  // Design panel actions (restyle, insert a Visual Kit image) are ordinary chat edits.
  const sendDesignEdit = async (request: string) => {
    const ok = await sendEdit(request);
    if (ok) {
      setView("preview");
      setMobilePane("chat");
    } else {
      setMobilePane("chat");
    }
    return ok;
  };

  const retryBuild = async (build: BuilderBuild) => {
    if (!project) return;
    setSendError("");
    try {
      if (build.kind === "create" && !hasCode) await codeBuild.mutateAsync({ projectId: project.id, modelChoice });
      else {
        const decoded = decodeSelectionRequest(build.request);
        await codeEdit.mutateAsync({ projectId: project.id, mode: "edit", request: decoded.text, modelChoice, ...(decoded.selection ? { selection: decoded.selection } : {}) });
      }
      await historyQuery.refetch();
    } catch (error) {
      setSendError(errorMessage(error, t("Ekki tókst að hefja smíðina aftur.", "Could not restart the build.")));
    }
  };

  const fixRuntime = async (override?: CodeFrameRuntimeError) => {
    const error = override ?? runtimeError;
    if (!project || !error) return;
    const message = error.message.trim();
    try {
      await codeEdit.mutateAsync({
        projectId: project.id,
        mode: "fix",
        request: (message.length >= 3 ? message : `Villa í keyrslu: ${message || "óþekkt"}`).slice(0, 4000),
        stack: error.stack?.slice(0, 4000),
        modelChoice: "auto",
      });
      setRuntimeError(null);
      setMobilePane("chat");
      await historyQuery.refetch();
    } catch {
      // The error is shown in the preview banner.
    }
  };

  // Phase 49: boot-time runtime errors on the freshly shown version trigger an automatic fix
  // (bounded per version); later or repeated errors keep the manual „Laga villu" button.
  const handleRuntimeError = (error: CodeFrameRuntimeError) => {
    const version = shownVersion ?? 0;
    const attempts = autoFixAttempts.current.get(version) ?? 0;
    const decision = decideAutoFix({
      errorAt: Date.now(),
      mountedAt: frameMountedAt.current,
      attempts,
      canFix: canEdit && !running && !viewingOld,
    });
    if (decision.action === "auto-fix") {
      autoFixAttempts.current.set(version, attempts + 1);
      setNotice(AUTO_FIX_NOTICE);
      void fixRuntime(error);
      return;
    }
    setRuntimeError(error);
  };

  // Phase 50: game projects auto-playtest every mounted version; errors feed the same
  // bounded auto-fix path as runtime errors, a clean run just confirms quietly.
  // projects.byId does not return the spec — repeat the same keyword analysis as the design plan.
  const isGameProject = wantsGame(projectQuery.data?.prompt) || wantsGame(projectQuery.data?.name);
  const [adOfferHidden, setAdOfferHidden] = useState(() => { try { return sessionStorage.getItem(`adOffer:${id ?? ""}`) === "1"; } catch { return false; } });
  const handlePlaytest = (report: CodeFramePlaytestReport) => {
    if (report.errors.length > 0) {
      handleRuntimeError({ message: `Leikprófun fann villu: ${report.errors[0]}`, stack: report.errors.join("\n").slice(0, 2000) });
      return;
    }
    setNotice(t(`Leikprófun tókst — ${report.frames} rammar á 6 sekúndum, engar villur. Sjónræn endurskoðun í gangi…`, `Playtest passed — ${report.frames} frames in 6 seconds, no errors. Visual review running…`));
  };

  // Phase 52+54: visual feedback loop with bounded iteration. After a clean playtest the frame
  // sends a screenshot; a vision model compares it with the brief. Issues trigger a FREE quality
  // fix (mode "fix", fixKind "visual" — never silently charges credits). Each fixed version mounts
  // → playtest → screenshot → review again, so the loop iterates by itself, but a chain bound
  // (max 2 consecutive visual fixes) hands control back to the user with the critique when the
  // vision model keeps finding new issues.
  const visualChain = useRef<{ fixes: number }>({ fixes: 0 });
  const MAX_VISUAL_CHAIN_FIXES = 2;
  // Phase 71: advisory website review — once per freshly built version, never auto-applied.
  const latestBuild = builds[builds.length - 1];
  const freshVersion = latestBuild && latestBuild.status === "succeeded" && latestBuild.resultVersion && Date.now() - new Date(latestBuild.createdAt).getTime() < 60 * 60_000
    ? latestBuild.resultVersion
    : null;
  const [siteReview, setSiteReview] = useState<{ version: number; issues: string[]; score: number | null; review: SiteReviewResult } | null>(null);
  const reviewKey = project && freshVersion ? `amplify:site-review:${project.id}:${freshVersion}` : "";
  const reviewSite = !isGameProject && canEdit && !running && !viewingOld && Boolean(freshVersion) && freshVersion === shownVersion
    && (() => { try { return !sessionStorage.getItem(reviewKey); } catch { return true; } })();
  // Phase 75: hidden frames for the second fix alternative; resolves with its review (or null).
  const [candidateProbe, setCandidateProbe] = useState<{ key: number; bundle: string; css: string; resolve: (shots: CandidateShots) => void } | null>(null);
  const adoptCandidate = trpc.projects.adoptCandidate.useMutation();
  const reviewCandidate = async (projectId: number, buildId: number): Promise<SiteReviewResult | null> => {
    try {
      const candidate = await utils.projects.buildCandidate.fetch({ projectId, buildId });
      if (!candidate) return null;
      setNotice(t("Ber saman tvær tillögur að lagfæringu…", "Comparing two fix candidates…"));
      const shots = await new Promise<CandidateShots>(resolve => setCandidateProbe({ key: Date.now(), bundle: candidate.bundle, css: candidate.css, resolve }));
      setCandidateProbe(null);
      if (!shots.desktop) return null;
      const result = await visualReview.mutateAsync({ projectId, image: shots.desktop, kind: "site", ...(shots.mobile ? { mobileImage: shots.mobile } : {}) });
      return (result.review as SiteReviewResult | null) ?? null;
    } catch {
      setCandidateProbe(null);
      return null;
    }
  };
  const handleSiteScreenshot = async (shot: CodeFrameScreenshot) => {
    if (!shot.ok || !shot.image || !project || !freshVersion || !reviewKey) return;
    const version = freshVersion;
    setMobileWaiting(true);
    try { sessionStorage.setItem(reviewKey, "1"); } catch { /* private mode */ }
    const mobileImage = await waitForMobileShot(9000);
    setMobileWaiting(false);
    const baseKey = `amplify:site-fix-base:${project.id}`;
    try {
      const result = await visualReview.mutateAsync({ projectId: project.id, image: shot.image, kind: "site", ...(mobileImage ? { mobileImage } : {}) });
      const review = result.review as SiteReviewResult | null;
      if (!review) return;
      const score = typeof review.score === "number" ? review.score : null;
      const scoreLabel = score !== null ? t(` · hönnunareinkunn ${score.toLocaleString("is-IS")}/10`, ` · design score ${score.toLocaleString("en-US")}/10`) : "";
      // Phase 74: this version came from an automatic fix — keep it only if it is not clearly worse.
      let base: SiteFixBase | null = null;
      try { base = parseSiteFixBase(sessionStorage.getItem(baseKey)); } catch { /* private mode */ }
      if (base && base.fromVersion !== version && latestBuild?.id === base.buildId) {
        try { sessionStorage.removeItem(baseKey); } catch { /* private mode */ }
        // Phase 75: the fix build may have stored a second alternative (B) — review it the same way.
        const alternate = latestBuild.progress?.alternate === true && canEdit ? await reviewCandidate(project.id, base.buildId) : null;
        const pick = pickSiteFixWinner(base.review, review, alternate);
        const target = versions.find(entry => entry.version === base.fromVersion);
        if (pick.winner === "b" && alternate) {
          try {
            await adoptCandidate.mutateAsync({ projectId: project.id, buildId: base.buildId });
            setViewVersion(null);
            setNotice(siteFixPickNotice(pick, base.fromVersion));
            if (siteReviewNeedsFix(alternate)) setSiteReview({ version, issues: siteReviewItems(alternate), score: typeof alternate.score === "number" ? alternate.score : null, review: alternate });
            await refreshAll();
            return;
          } catch { /* fall through: keep A */ }
        }
        if (pick.winner === "base" && target && canEdit) {
          try {
            await rollback.mutateAsync({ projectId: project.id, versionId: target.id });
            setViewVersion(null);
            setSiteReview({ version: base.fromVersion, issues: siteReviewItems(base.review), score: typeof base.review.score === "number" ? base.review.score : null, review: base.review });
            setNotice(siteFixPickNotice(pick, base.fromVersion));
            await refreshAll();
            return;
          } catch { /* fall through: keep the fixed version */ }
        } else if (pick.winner !== "base") {
          setNotice(siteFixPickNotice({ ...pick, winner: "a" }, base.fromVersion));
          if (siteReviewNeedsFix(review)) setSiteReview({ version, issues: siteReviewItems(review), score, review });
          return;
        }
      }
      if (!siteReviewNeedsFix(review)) {
        setNotice(`${t("Gæðayfirferð", "Quality review")}${mobileImage ? t(" (tölva + farsími)", " (desktop + mobile)") : ""}${t(": engin augljós útlitsvandamál fundust", ": no obvious visual issues found")}${scoreLabel}.`);
        return;
      }
      // Phase 73: one free automatic fix (defects or weak art-direction score), then advisory again.
      const autoKey = `amplify:site-autofix:${project.id}`;
      let lastAutoFix: number | null = null;
      try { const stored = Number(sessionStorage.getItem(autoKey)); lastAutoFix = Number.isFinite(stored) && stored > 0 ? stored : null; } catch { /* private mode */ }
      if (canEdit && !running && shouldAutoFixSite(review, lastAutoFix)) {
        try { sessionStorage.setItem(autoKey, String(Date.now())); } catch { /* private mode */ }
        const count = siteReviewItems(review).length;
        setNotice(t(`Gæðayfirferð${scoreLabel} — lagar ${count} atriði sjálfkrafa (ókeypis)…`, `Quality review${scoreLabel} — fixing ${count} items automatically (free)…`));
        void codeEdit.mutateAsync({ projectId: project.id, mode: "fix", fixKind: "visual", request: siteFixCritique(review), modelChoice: "auto" })
          .then(result => {
            try { sessionStorage.setItem(baseKey, JSON.stringify({ fromVersion: version, buildId: result.buildId, review, at: Date.now() } satisfies SiteFixBase)); } catch { /* private mode */ }
            return historyQuery.refetch();
          })
          .catch(() => setSiteReview({ version, issues: siteReviewItems(review), score, review }));
        return;
      }
      setSiteReview({ version, issues: siteReviewItems(review), score, review });
    } catch { /* advisory only */ }
  };
  const fixSiteReview = () => {
    if (!project || !siteReview) return;
    const critique = siteFixCritique(siteReview.review);
    setSiteReview(null);
    void codeEdit.mutateAsync({ projectId: project.id, mode: "fix", fixKind: "visual", request: critique, modelChoice: "auto" })
      .then(() => historyQuery.refetch())
      .catch(error => setSendError(errorMessage(error, t("Gæðalagfæring mistókst.", "The quality fix failed."))));
  };
  const handleScreenshot = async (shot: CodeFrameScreenshot) => {
    if (!isGameProject) return handleSiteScreenshot(shot);
    if (!shot.ok || !shot.image || !project) return;
    let review;
    // Phase 97: the server's playtest bot already played this version — reuse its verdict instead of a
    // second single-screenshot review.
    const serverQa = latestBuild?.status === "succeeded" && latestBuild.resultVersion === shownVersion ? latestBuild.progress?.qa : undefined;
    if (serverQa?.ran) {
      review = { ok: serverQa.hard.length === 0 && (serverQa.score ?? 0) >= 7, issues: [...serverQa.hard, ...serverQa.issues] };
    } else {
      try {
        const result = await visualReview.mutateAsync({ projectId: project.id, image: shot.image });
        review = result.review;
      } catch {
        return; // silent: review is an enhancement, never a blocker
      }
    }
    if (!review) return;
    if (review.ok || review.issues.length === 0) {
      visualChain.current.fixes = 0;
      setNotice(t("Sjónræn endurskoðun: myndin samsvarar bréfinu — engin athugasemd.", "Visual review: the image matches the brief — no issues."));
      return;
    }
    const critique = review.issues.slice(0, 3).map(issue => `- ${issue}`).join("\n");
    if (visualChain.current.fixes >= MAX_VISUAL_CHAIN_FIXES || !canEdit || running || viewingOld) {
      setNotice(t(`Sjónræn endurskoðun fann ${review.issues.length} atriði til úrbóta — endurbættu með prompti í spjallinu.`, `Visual review found ${review.issues.length} items to improve — refine with a prompt in the chat.`));
      return;
    }
    visualChain.current.fixes += 1;
    setNotice(t(`Sjónræn endurskoðun fann ósamsvörun við bréfið — laga sjálfkrafa (ókeypis gæðalagfæring ${visualChain.current.fixes}/${MAX_VISUAL_CHAIN_FIXES})…`, `Visual review found a mismatch with the brief — fixing automatically (free quality fix ${visualChain.current.fixes}/${MAX_VISUAL_CHAIN_FIXES})…`));
    void codeEdit.mutateAsync({
      projectId: project.id,
      mode: "fix",
      fixKind: "visual",
      request: critique,
      modelChoice: "auto",
    }).then(() => historyQuery.refetch()).catch(error => setSendError(errorMessage(error, t("Sjálfvirk gæðalagfæring mistókst.", "The automatic quality fix failed."))));
  };

  const startCodeBuild = async () => {
    if (!project) return;
    setSendError("");
    try {
      await codeBuild.mutateAsync({ projectId: project.id, modelChoice });
      await historyQuery.refetch();
      void utils.credits.balance.invalidate();
    } catch (error) {
      setSendError(errorMessage(error, t("Ekki tókst að hefja smíðina.", "Could not start the build.")));
    }
  };

  const saveCode = async (input: { baseVersion: number; files: WorkbenchFile[]; summary?: string }): Promise<WorkbenchSaveResult> => {
    if (!project) return { ok: false, errors: [t("Verkefnið fannst ekki.", "Project not found.")] };
    try {
      const result = await codeSave.mutateAsync({ projectId: project.id, baseVersion: input.baseVersion, files: input.files, summary: input.summary });
      if (!result.ok) return { ok: false, errors: result.errors };
      setViewVersion(null);
      setRuntimeError(null);
      setNotice(result.changed ? t(`Breytingin er vistuð sem útgáfa ${result.version}. Engin inneign var notuð.`, `The change is saved as version ${result.version}. No build credits were used.`) : t("Engar breytingar fundust.", "No changes found."));
      await refreshAll();
      return { ok: true, version: result.version };
    } catch (error) {
      return { ok: false, errors: [errorMessage(error, t("Ekki tókst að vista kóðann.", "Could not save the code."))] };
    }
  };

  const restoreVersion = async () => {
    if (!project || viewVersion === null) return;
    const target = versions.find(version => version.version === viewVersion);
    if (!target) return;
    try {
      await rollback.mutateAsync({ projectId: project.id, versionId: target.id });
      setViewVersion(null);
      setNotice(t(`Útgáfa ${target.version} er nú virk. Engin inneign var notuð.`, `Version ${target.version} is now active. No build credits were used.`));
      await refreshAll();
    } catch (error) {
      setNotice(errorMessage(error, t("Ekki tókst að gera útgáfuna virka.", "Could not make the version active.")));
    }
  };

  const selectVersion = (value: number | null) => {
    if (dirty && !window.confirm(t("Óvistaðar kóðabreytingar tapast ef þú skiptir um útgáfu. Halda áfram?", "Unsaved code changes will be lost if you switch versions. Continue?"))) return;
    setViewVersion(value === currentVersion ? null : value);
  };

  const submitFromFrame: CodeFrameSubmit = async (entityId, data) => {
    if (!project) return { ok: false, error: t("Verkefnið fannst ekki.", "Project not found.") };
    try {
      await createRecord.mutateAsync({ projectId: project.id, entityId, data: toEntityData(data) });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, t("Ekki tókst að vista formið.", "Could not save the form.")) };
    }
  };

  const publicPath = project?.publishedVersion && project.publicSlug ? `/share/${project.publicSlug}` : "";
  const copyLink = async () => {
    if (!publicPath) return;
    try {
      await navigator.clipboard?.writeText(`${canonicalOrigin(window.location.href)}${publicPath}`);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      setLinkCopied(false);
    }
  };

  if (auth.loading || (validId && projectQuery.isLoading)) {
    return <div className="preview-loading"><div className="loading-orbit" /><span>{t("Opna smiðjuna…", "Opening the builder…")}</span></div>;
  }
  if (!auth.user) return null;
  if (!validId || !project || projectQuery.isError) {
    return (
      <div className="preview-error">
        <h1>{t("Verkefnið fannst ekki.", "Project not found.")}</h1>
        <p>{t("Það gæti hafa verið fjarlægt eða þú hefur ekki aðgang að því.", "It may have been removed, or you don't have access to it.")}</p>
        <button type="button" className="build-btn" onClick={() => setLocation("/stofa")}>{t("Til baka", "Back")}</button>
      </div>
    );
  }

  const firstBuildLabel = runningBuild?.progress?.phase === "planning"
    ? t("Amplify skipuleggur verkefnið…", "Amplify is planning the project…")
    : runningBuild?.progress?.files.length
      ? t(`Skrifar ${runningBuild.progress.files.length} ${runningBuild.progress.files.length === 1 ? "skrá" : "skrár"}…`, `Writing ${runningBuild.progress.files.length} ${runningBuild.progress.files.length === 1 ? "file" : "files"}…`)
      : t("Amplify er að smíða fyrstu útgáfuna…", "Amplify is building the first version…");
  const statusLabel = running ? t("Í smíðum", "Building") : shownVersion ? t(`Útgáfa ${shownVersion}`, `Version ${shownVersion}`) : t("Engin kóðaútgáfa", "No code version");
  const pane = (
    <div className="builder-canvas">
      {viewingOld && view !== "design" && (
        <div className="builder-old-version" role="status">
          <span>{t("Þú ert að skoða útgáfu", "You are viewing version")} {viewVersion}. {t("Virk útgáfa er", "The active version is")} {currentVersion}.</span>
          <div>
            <button type="button" className="text-button" onClick={() => selectVersion(null)}>{t("Fara í virka útgáfu", "Go to the active version")}</button>
            {canEdit && (
              <button type="button" className="build-btn small" onClick={() => void restoreVersion()} disabled={rollback.isPending || running}>
                {rollback.isPending ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />} {t("Gera þessa virka", "Make this active")}
              </button>
            )}
          </div>
        </div>
      )}
      {view === "design" ? (
        <div className="builder-pane-slot design-slot">
          <DesignPanel
            projectId={project.id}
            canEdit={canEdit}
            running={running}
            hasCode={hasCode}
            editCredits={modelCredits}
            onRequestEdit={sendDesignEdit}
          />
        </div>
      ) : null}
      {view === "export" ? (
        <div className="builder-pane-slot design-slot">
          <ExportPanel projectId={project.id} canEdit={canEdit} hasCode={hasCode} />
        </div>
      ) : null}
      {view === "ads" ? (
        <div className="builder-pane-slot builder-ads-slot" style={{ overflow: "auto" }}>
          <AdsPanel projectId={project.id} game={isGameProject} />
        </div>
      ) : null}
      {view === "connect" ? (
        <div className="builder-pane-slot builder-ads-slot" style={{ overflow: "auto" }}>
          <ConnectAiPanel projectId={project.id} game={isGameProject} />
        </div>
      ) : null}
      {view === "github" ? (
        <div className="builder-pane-slot design-slot">
          <GitHubPanel projectId={project.id} canEdit={canEdit} hasCode={hasCode} />
        </div>
      ) : null}
      {!hasCode && !running && !versionsQuery.isLoading && !historyQuery.isLoading ? (
        <div className="builder-placeholder builder-start" hidden={view === "design" || view === "export" || view === "github" || view === "ads" || view === "connect"}>
          <Code2 size={22} aria-hidden="true" />
          <h2>{t("Þetta verkefni á engan kóða ennþá", "This project has no code yet")}</h2>
          <p>{t("Amplify skrifar React-kóða út frá lýsingunni, þýðir hann og opnar lifandi forskoðun hér. Þú fylgist með hverri skrá í samtalinu.", "Amplify writes React code from the description, compiles it and opens a live preview here. You follow each file in the chat.")}</p>
          {canEdit ? (
            <button type="button" className="build-btn" onClick={() => void startCodeBuild()} disabled={codeBuild.isPending}>
              {codeBuild.isPending ? <Loader2 size={14} className="spin" /> : <Rocket size={14} />} {t(`Smíða kóða · ${modelCredits} inneignir`, `Build code · ${modelCredits} build credits`)}
            </button>
          ) : <p>{t("Eigandi eða ritstjóri getur hafið smíðina.", "The owner or an editor can start the build.")}</p>}
          {sendError && <p className="builder-send-error" role="alert">{sendError}</p>}
        </div>
      ) : (
        <>
          <div className="builder-pane-slot" hidden={view !== "preview"}>
            <BuilderPreview
              title={project.name}
              appKey={`p${project.id}`}
              bundle={bundleQuery.data?.bundle ? { bundle: bundleQuery.data.bundle, css: bundleQuery.data.css ?? "" } : null}
              loading={bundleQuery.isLoading || versionsQuery.isLoading}
              firstBuild={!hasCode && running}
              firstBuildLabel={firstBuildLabel}
              viewingOld={viewingOld}
              version={shownVersion}
              runtimeError={runtimeError}
              onRuntimeError={handleRuntimeError}
              autoPlaytest={isGameProject}
              onPlaytest={handlePlaytest}
              autoReview={isGameProject}
              onScreenshot={handleScreenshot}
              onFix={() => void fixRuntime()}
              fixing={codeEdit.isPending}
              fixError={codeEdit.error?.message ?? ""}
              canFix={canEdit && !running && !viewingOld}
              onSubmit={submitFromFrame}
              canInspect={canEdit && hasCode && !running && !viewingOld}
              inspecting={inspecting && canEdit && !running && !viewingOld}
              onToggleInspect={() => setInspecting(value => !value)}
              onSelect={picked => { setSelection(picked); setInspecting(false); setMobilePane("chat"); }}
              onSelectCancel={() => setInspecting(false)}
              reviewOnReady={reviewSite}
              mobileProbe={reviewSite || mobileWaiting}
              onMobileScreenshot={handleMobileScreenshot}
              siteReview={siteReview && siteReview.version === shownVersion ? siteReview.issues : null}
              siteReviewScore={siteReview && siteReview.version === shownVersion ? siteReview.score : null}
              onFixReview={fixSiteReview}
              onDismissReview={() => setSiteReview(null)}
            />
            {candidateProbe && (
              <CandidateProbe key={candidateProbe.key} bundle={candidateProbe.bundle} css={candidateProbe.css} title={project.name} onDone={candidateProbe.resolve} />
            )}
          </div>
          {codeOpened && (
            <div className="builder-pane-slot" hidden={view !== "code"}>
              {!canEdit ? (
                <div className="builder-placeholder"><p>{t("Kóðinn er aðeins sýnilegur eiganda og ritstjórum verkefnisins.", "The code is only visible to the owner and editors of the project.")}</p></div>
              ) : !shownVersion ? (
                <div className="builder-placeholder">
                  <p>{running ? t("Kóðinn birtist hér um leið og fyrsta útgáfan er vistuð. Fylgstu með skránum verða til í samtalinu.", "The code appears here as soon as the first version is saved. Watch the files come to life in the chat.") : t("Engin kóðaútgáfa er til ennþá.", "No code version yet.")}</p>
                </div>
              ) : sourceQuery.isLoading || !sourceQuery.data ? (
                <div className="builder-placeholder"><p><Loader2 size={14} className="spin" /> {t("Hleð kóða…", "Loading code…")}</p></div>
              ) : (
                <CodeWorkbench
                  files={sourceQuery.data.files ?? []}
                  version={sourceQuery.data.version}
                  canEdit={canEdit && !viewingOld}
                  locked={running}
                  saving={codeSave.isPending}
                  onSave={saveCode}
                  onDirtyChange={setDirty}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="builder-page">
      <header className="builder-top">
        <div className="builder-top-left">
          <Link href="/stofa" className="builder-back" aria-label={t("Til baka á forsíðu", "Back to home")} onClick={guardLeave}><ArrowLeft size={16} /></Link>
          <div className="builder-title">
            <strong title={project.name}>{project.name}</strong>
            <span className={running ? "builder-status running" : "builder-status"}>
              {running && <Loader2 size={11} className="spin" />} {statusLabel}
            </span>
          </div>
        </div>

        <div className="builder-view-toggle" role="tablist" aria-label={t("Sýn", "View")}>
          <button type="button" role="tab" aria-selected={view === "preview"} className={view === "preview" ? "active" : ""} onClick={() => { setView("preview"); setMobilePane("canvas"); }}>
            <Eye size={14} /> {t("Forskoðun", "Preview")}
          </button>
          <button type="button" role="tab" aria-selected={view === "code"} className={view === "code" ? "active" : ""} onClick={() => { setView("code"); setMobilePane("canvas"); }}>
            <Code2 size={14} /> {t("Kóði", "Code")}
          </button>
          <button type="button" role="tab" aria-selected={view === "design"} className={view === "design" ? "active" : ""} onClick={() => { setView("design"); setMobilePane("canvas"); }}>
            <Palette size={14} /> {t("Hönnun", "Design")}
          </button>
          <button type="button" role="tab" aria-selected={view === "export"} className={view === "export" ? "active" : ""} onClick={() => { setView("export"); setMobilePane("canvas"); }}>
            <Download size={14} /> {t("Útflutningur", "Export")}
          </button>
          <button type="button" role="tab" aria-selected={view === "github"} className={view === "github" ? "active" : ""} onClick={() => { setView("github"); setMobilePane("canvas"); }}>
            <Github size={14} /> GitHub
          </button>
          <button type="button" role="tab" aria-selected={view === "ads"} className={view === "ads" ? "active" : ""} onClick={() => { setView("ads"); setMobilePane("canvas"); }}>
            <PlayCircle size={14} /> {t("Playable ads", "Playable ads")}
          </button>
          <button type="button" role="tab" aria-selected={view === "connect"} className={view === "connect" ? "active" : ""} onClick={() => { setView("connect"); setMobilePane("canvas"); }}>
            <Plug size={14} /> {t("Gervigreind", "Connect to AI")}
          </button>
        </div>

        <div className="builder-top-right">
          <LangSwitch />
          {codeVersions.length > 0 && (
            <label className="builder-version-select">
              <span className="sr-only">{t("Útgáfa", "Version")}</span>
              <select value={shownVersion ?? ""} onChange={event => selectVersion(Number(event.target.value))}>
                {codeVersions.map(version => (
                  <option key={version.id} value={version.version}>
                    {t(`Útgáfa ${version.version}`, `Version ${version.version}`)}{version.version === currentVersion ? t(" · virk", " · active") : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <nav className="builder-links" aria-label={t("Önnur verkfæri", "Other tools")}>
            <Link href={`/projects/${project.id}`} title={t("Vinnusvæði", "Workspace")} onClick={guardLeave}><LayoutGrid size={15} /><span className="sr-only">{t("Vinnusvæði", "Workspace")}</span></Link>
            <Link href={`/projects/${project.id}/markadsefni`} title={t("Markaðsefni", "Marketing content")} onClick={guardLeave}><Megaphone size={15} /><span className="sr-only">{t("Markaðsefni", "Marketing content")}</span></Link>
            <Link href={`/projects/${project.id}/innsyn`} title={t("Innsýn", "Insights")} onClick={guardLeave}><BarChart3 size={15} /><span className="sr-only">{t("Innsýn", "Insights")}</span></Link>
          </nav>
          {publicPath ? (
            <div className="builder-published">
              <a href={publicPath} target="_blank" rel="noopener noreferrer" className="text-button"><ExternalLink size={13} /> {t("Birt", "Published")}</a>
              <button type="button" className="icon-button" onClick={() => void copyLink()} aria-label={t("Afrita tengil", "Copy link")} title={t("Afrita tengil", "Copy link")}>
                {linkCopied ? <Check size={14} /> : <Copy size={14} />}
              </button>
              {project.accessRole === "owner" && (
                <button type="button" className="icon-button" onClick={() => setSlugDraft(suggestSlug(project.publicSlug, project.name))} aria-label={t("Breyta slóð", "Edit link")} title={t("Breyta slóð", "Edit link")}>
                  <Pencil size={14} />
                </button>
              )}
              {project.accessRole === "owner" && (
                <button type="button" className="text-button muted" onClick={() => unpublish.mutate({ projectId: project.id })} disabled={unpublish.isPending}>{t("Taka úr birtingu", "Unpublish")}</button>
              )}
            </div>
          ) : project.accessRole === "owner" ? (
            <button type="button" className="build-btn small" onClick={() => publish.mutate({ projectId: project.id })} disabled={!hasCode || publish.isPending || running}>
              {publish.isPending ? <Loader2 size={13} className="spin" /> : <Rocket size={13} />} {t("Birta", "Publish")}
            </button>
          ) : null}
        </div>
      </header>

      {slugDraft !== null && publicPath && (
        <form className="builder-notice" role="status" onSubmit={e => { e.preventDefault(); if (!validateSlug(slugDraft)) setSlug.mutate({ projectId: project.id, slug: slugDraft }); }}>
          <span>{canonicalOrigin(window.location.href)}/share/</span>
          <input value={slugDraft} onChange={e => setSlugDraft(e.target.value.toLowerCase())} maxLength={60} aria-label={t("Slóð", "Link")} style={{ minWidth: 160 }} autoFocus />
          <button type="submit" className="build-btn small" disabled={setSlug.isPending || !!validateSlug(slugDraft)}>{t("Vista", "Save")}</button>
          <button type="button" className="text-button muted" onClick={() => setSlugDraft(null)}>{t("Hætta við", "Cancel")}</button>
          <small>{validateSlug(slugDraft) ?? t("Gamla slóðin vísar áfram á þá nýju (301).", "The old link keeps redirecting to the new one (301).")}{setSlug.error ? ` ${setSlug.error.message}` : ""}</small>
        </form>
      )}
      {(notice || publish.error || unpublish.error) && (
        <div className="builder-notice" role="status">{notice || publish.error?.message || unpublish.error?.message}</div>
      )}

      <div className="builder-mobile-tabs" role="tablist" aria-label={t("Svæði", "Panels")}>
        <button type="button" role="tab" aria-selected={mobilePane === "chat"} className={mobilePane === "chat" ? "active" : ""} onClick={() => setMobilePane("chat")}><MessageSquare size={14} /> {t("Samtal", "Chat")}</button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "preview"} className={mobilePane === "canvas" && view === "preview" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("preview"); }}><Eye size={14} /> {t("Forskoðun", "Preview")}</button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "code"} className={mobilePane === "canvas" && view === "code" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("code"); }}><Code2 size={14} /> {t("Kóði", "Code")}</button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "export"} className={mobilePane === "canvas" && view === "export" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("export"); }}>
          <Download size={14} /> <span>{t("Útflutningur", "Export")}</span>
        </button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "github"} className={mobilePane === "canvas" && view === "github" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("github"); }}>
          <Github size={14} /> <span>GitHub</span>
        </button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "design"} className={mobilePane === "canvas" && view === "design" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("design"); }}><Palette size={14} /> {t("Hönnun", "Design")}</button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "ads"} className={mobilePane === "canvas" && view === "ads" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("ads"); }}><PlayCircle size={14} /> {t("Playable ads", "Playable ads")}</button>
        <button type="button" role="tab" aria-selected={mobilePane === "canvas" && view === "connect"} className={mobilePane === "canvas" && view === "connect" ? "active" : ""} onClick={() => { setMobilePane("canvas"); setView("connect"); }}><Plug size={14} /> {t("Gervigreind", "Connect to AI")}</button>
      </div>

      {isGameProject && hasCode && !running && !viewingOld && view === "preview" && !adOfferHidden && (
        <div role="status" style={{ position: "fixed", left: 12, bottom: 64, zIndex: 40, maxWidth: 330, background: "#0d130e", border: "1px solid #E0622A", color: "#E8E1D1", borderRadius: 12, padding: "10px 12px", fontSize: 14, boxShadow: "0 6px 24px #0008" }}>
          <div style={{ marginBottom: 8 }}>Your game is ready. Turn it into a playable ad people can try before they tap through.</div>
          <button type="button" style={{ background: "#E0622A", color: "#fff", border: 0, borderRadius: 999, padding: "8px 16px", fontWeight: 800, marginRight: 8 }} onClick={() => { setView("ads"); setMobilePane("canvas"); }}>Make a playable ad</button>
          <button type="button" style={{ background: "transparent", color: "#E8E1D1", border: "1px solid #E8E1D155", borderRadius: 999, padding: "8px 12px" }} onClick={() => { setAdOfferHidden(true); try { sessionStorage.setItem(`adOffer:${id ?? ""}`, "1"); } catch { /* ignore */ } }}>Not now</button>
        </div>
      )}

      <main className={`builder-body pane-${mobilePane}`}>
        <BuilderChat
          builds={builds}
          canEdit={canEdit}
          hasCode={hasCode}
          running={running}
          sending={codeEdit.isPending && codeEdit.variables?.mode === "edit"}
          sendError={sendError}
          credits={modelCredits}
          onSend={sendEdit}
          selection={selection}
          onClearSelection={() => setSelection(null)}
          onRetry={build => void retryBuild(build)}
          retrying={codeBuild.isPending || codeEdit.isPending}
          onOpenVersion={version => { selectVersion(version); setView("preview"); setMobilePane("canvas"); }}
          activeVersion={shownVersion}
        />
        {pane}
      </main>
    </div>
  );
}
