import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { ArrowLeft, Coins, Loader2, Megaphone, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { MARKETING_COPY_COST_CREDITS, MARKETING_IMAGE_COST_CREDITS, type ImageQuality, type MarketingBrief, type MarketingCopy, type MasterFamily } from "@shared/marketing";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { uploadCampaignImage } from "@/lib/marketingApi";
import { BriefPanel } from "@/components/marketing/BriefPanel";
import { CopyPanel } from "@/components/marketing/CopyPanel";
import { VisualsPanel } from "@/components/marketing/VisualsPanel";
import { FormatsPanel } from "@/components/marketing/FormatsPanel";
import { errorText, type CampaignPatch } from "@/components/marketing/types";
import { usePostizReturnNotice } from "@/components/social/SocialShareDialog";

const STEPS = [
  { id: "skilabod", label: "Skilaboð" },
  { id: "texti", label: "Texti" },
  { id: "myndir", label: "Myndir og vörumerki" },
  { id: "snid", label: "Snið og niðurhal" },
] as const;
type StepId = (typeof STEPS)[number]["id"];
const JOB_POLL_MS = 2500;

export default function MarketingStudio() {
  const params = useParams<{ id: string }>();
  const projectId = Number(params.id);
  const search = useSearch();
  const [, setLocation] = useLocation();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  usePostizReturnNotice();

  const selectedFromUrl = Number(new URLSearchParams(search).get("herferd")) || null;
  const [step, setStep] = useState<StepId>("skilabod");
  const list = trpc.marketing.list.useQuery({ projectId }, { enabled: isAuthenticated && projectId > 0, retry: false });
  const campaigns = list.data?.campaigns ?? [];
  const campaignId = selectedFromUrl && campaigns.some(item => item.id === selectedFromUrl) ? selectedFromUrl : campaigns[0]?.id ?? null;
  const canEdit = list.data?.role !== undefined && list.data.role !== "viewer";
  const balance = trpc.credits.balance.useQuery(undefined, { enabled: isAuthenticated, retry: false });

  const [polling, setPolling] = useState(false);
  const view = trpc.marketing.get.useQuery({ campaignId: campaignId ?? 0 }, { enabled: Boolean(campaignId), retry: false, refetchInterval: polling ? JOB_POLL_MS : false });
  const running = useMemo(() => Object.values(view.data?.jobs ?? {}).some(job => job?.status === "running"), [view.data]);
  useEffect(() => setPolling(running), [running]);

  // Previews are cached per revision on the server; a new revision means new pixels.
  const lastRevision = useRef<number | null>(null);
  useEffect(() => {
    const revision = view.data?.campaign.revision;
    if (revision === undefined || !campaignId) return;
    if (lastRevision.current !== null && lastRevision.current !== revision) void utils.marketing.preview.invalidate({ campaignId });
    lastRevision.current = revision;
  }, [view.data?.campaign.revision, campaignId, utils]);

  // Report finished image jobs once (succeeded or refunded).
  const seenJobs = useRef(new Map<number, string>());
  useEffect(() => {
    for (const job of Object.values(view.data?.jobs ?? {})) {
      if (!job) continue;
      const previous = seenJobs.current.get(job.id);
      seenJobs.current.set(job.id, job.status);
      if (previous !== "running") continue;
      if (job.status === "succeeded") toast.success("Myndin er tilbúin.", { description: "Forskoðanir uppfærast sjálfkrafa." });
      if (job.status === "failed") {
        toast.error(job.error || "Myndagerð mistókst.", { description: "Inneignin var endurgreidd." });
        void balance.refetch();
      }
    }
  }, [view.data?.jobs, balance]);

  const selectCampaign = (id: number) => setLocation(`/projects/${projectId}/markadsefni?herferd=${id}`, { replace: true });
  const create = trpc.marketing.create.useMutation({
    onSuccess: async campaign => {
      await utils.marketing.list.invalidate({ projectId });
      selectCampaign(campaign.id);
      setStep("skilabod");
    },
    onError: error => toast.error(errorText(error)),
  });
  const remove = trpc.marketing.remove.useMutation({
    onSuccess: async () => {
      await utils.marketing.list.invalidate({ projectId });
      setLocation(`/projects/${projectId}/markadsefni`, { replace: true });
      toast("Herferðinni var eytt.");
    },
    onError: error => toast.error(errorText(error)),
  });
  const update = trpc.marketing.update.useMutation();
  const generateCopy = trpc.marketing.generateCopy.useMutation();
  const generateImage = trpc.marketing.generateImage.useMutation();
  const [generatingFamily, setGeneratingFamily] = useState<MasterFamily | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  const refresh = async () => {
    await Promise.all([utils.marketing.get.invalidate({ campaignId: campaignId ?? 0 }), utils.marketing.list.invalidate({ projectId })]);
  };
  const patch = async (value: CampaignPatch) => {
    if (!campaignId || !view.data) return;
    try {
      await update.mutateAsync({ campaignId, expectedRevision: view.data.campaign.revision, patch: value });
      await refresh();
    } catch (error) {
      toast.error(errorText(error));
      await refresh();
      throw error;
    }
  };
  const writeCopy = async (brief: MarketingBrief) => {
    if (!campaignId || !view.data) return;
    try {
      await update.mutateAsync({ campaignId, expectedRevision: view.data.campaign.revision, patch: { brief } });
      await generateCopy.mutateAsync({ campaignId });
      await refresh();
      void balance.refetch();
      toast.success("Textinn er tilbúinn.", { description: `${MARKETING_COPY_COST_CREDITS} inneignir notaðar. Farðu yfir hann í næsta skrefi.` });
      setStep("texti");
    } catch (error) {
      toast.error(errorText(error));
      await refresh();
      void balance.refetch();
    }
  };
  const startImage = async (family: MasterFamily, quality: ImageQuality) => {
    if (!campaignId) return;
    setGeneratingFamily(family);
    try {
      await generateImage.mutateAsync({ campaignId, family, quality });
      setPolling(true);
      await utils.marketing.get.invalidate({ campaignId });
      void balance.refetch();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setGeneratingFamily(null);
    }
  };
  const upload = async (slot: MasterFamily | "logo", file: File) => {
    if (!campaignId) return;
    setUploadingSlot(slot);
    try {
      await uploadCampaignImage(campaignId, slot, file);
      await refresh();
      toast.success(slot === "logo" ? "Merkið var vistað." : "Myndin var vistuð.");
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setUploadingSlot(null);
    }
  };

  if (!authLoading && !isAuthenticated) {
    return (
      <div className="mk-page">
        <main className="mk-main mk-center">
          <Megaphone size={22} aria-hidden="true" />
          <h1>Markaðsefni</h1>
          <p>Skráðu þig inn til að búa til auglýsingar fyrir verkefnið þitt.</p>
          <button type="button" className="mk-btn primary" onClick={() => startLogin(`/projects/${projectId}/markadsefni`)}>Skrá inn</button>
        </main>
      </div>
    );
  }

  const data = view.data;
  return (
    <div className="mk-page">
      <header className="mk-top">
        <Link href={`/projects/${projectId}`} className="credits-back"><ArrowLeft size={15} aria-hidden="true" /> Til baka í vinnusvæði</Link>
        <span className="credits-brand">Amplify <em>Markaðsefni</em></span>
        <Link href="/inneign" className="mk-balance" aria-label="Inneign — kaupa meira"><Coins size={14} aria-hidden="true" /> {balance.data ?? "—"} inneignir</Link>
      </header>
      <main className="mk-main">
        <section className="mk-hero" aria-labelledby="mk-title">
          <span className="eyebrow">Markaðsstúdíó{data ? ` · ${data.project.name}` : ""}</span>
          <h1 id="mk-title">Auglýsingar sem eru <em>tilbúnar til birtingar.</em></h1>
          <p>Ein herferð verður að nákvæmum sniðum fyrir Instagram, Facebook, Google Display, vef og fréttabréf. Íslenskir stafir eru alltaf réttir, örugg svæði virt og skráarstærðir innan marka. Texti kostar {MARKETING_COPY_COST_CREDITS} inneignir, hver gervigreindarmynd {MARKETING_IMAGE_COST_CREDITS}; forskoðun og niðurhal eru ókeypis.</p>
        </section>

        {list.error ? (
          <p className="credits-notice is-error" role="alert">{errorText(list.error, "Ekki tókst að sækja herferðir verkefnisins.")}</p>
        ) : (
          <div className="mk-shell">
            <aside className="mk-campaigns" aria-label="Herferðir">
              <div className="mk-campaigns-head">
                <h2>Herferðir</h2>
                {canEdit && (
                  <button type="button" className="mk-icon-btn" aria-label="Ný herferð" disabled={create.isPending} onClick={() => create.mutate({ projectId, name: "" })}>
                    {create.isPending ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                  </button>
                )}
              </div>
              {list.isLoading && <p className="mk-hint">Sæki…</p>}
              <ul>
                {campaigns.map(item => (
                  <li key={item.id}>
                    <button type="button" className={item.id === campaignId ? "is-active" : ""} aria-current={item.id === campaignId ? "page" : undefined} onClick={() => selectCampaign(item.id)}>
                      <strong>{item.name}</strong>
                      <small>{formatIsDateTime(item.updatedAt)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>

            <div className="mk-editor">
              {!list.isLoading && campaigns.length === 0 && (
                <div className="mk-empty">
                  <Megaphone size={22} aria-hidden="true" />
                  <h2>Fyrsta herferðin</h2>
                  <p>Lýstu tilboðinu, láttu gervigreindina skrifa textann og búa til myndir — eða notaðu þínar eigin. Þú færð öll snið í einni zip-skrá.</p>
                  {canEdit && (
                    <button type="button" className="mk-btn primary" disabled={create.isPending} onClick={() => create.mutate({ projectId, name: "" })}>
                      {create.isPending ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} Búa til herferð
                    </button>
                  )}
                </div>
              )}
              {campaignId && !data && view.isLoading && <p className="mk-hint"><Loader2 size={14} className="spin" aria-hidden="true" /> Sæki herferð…</p>}
              {view.error && <p className="credits-notice is-error" role="alert">{errorText(view.error)}</p>}
              {data && (
                <>
                  <div className="mk-editor-head">
                    <input
                      key={`${data.campaign.id}-${data.campaign.revision}`}
                      className="mk-name"
                      defaultValue={data.campaign.name}
                      maxLength={80}
                      disabled={!canEdit}
                      aria-label="Heiti herferðar"
                      onBlur={event => {
                        const name = event.target.value.trim();
                        if (name && name !== data.campaign.name) void patch({ name }).catch(() => undefined);
                      }}
                      onKeyDown={event => event.key === "Enter" && event.currentTarget.blur()}
                    />
                    <span className="mk-saved">{update.isPending ? "Vista…" : `Vistað ${formatIsDateTime(data.campaign.updatedAt)}`}</span>
                    {canEdit && (
                      <button
                        type="button"
                        className="mk-icon-btn"
                        aria-label="Eyða herferð"
                        disabled={remove.isPending}
                        onClick={() => {
                          if (window.confirm(`Eyða herferðinni „${data.campaign.name}“? Myndir og texti hennar glatast.`)) remove.mutate({ campaignId: data.campaign.id });
                        }}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <nav className="mk-steps" aria-label="Skref herferðar">
                    {STEPS.map((item, index) => (
                      <button key={item.id} type="button" className={step === item.id ? "is-active" : ""} aria-current={step === item.id ? "step" : undefined} onClick={() => setStep(item.id)}>
                        <span>{index + 1}</span>
                        {item.label}
                      </button>
                    ))}
                  </nav>
                  {step === "skilabod" && <BriefPanel campaign={data.campaign} canEdit={canEdit} saving={update.isPending} generating={generateCopy.isPending} onSave={brief => patch({ brief })} onGenerateCopy={writeCopy} />}
                  {step === "texti" && <CopyPanel campaign={data.campaign} canEdit={canEdit} saving={update.isPending} onSave={(copy: MarketingCopy) => patch({ copy })} />}
                  {step === "myndir" && <VisualsPanel view={data} canEdit={canEdit} generatingFamily={generatingFamily} uploadingSlot={uploadingSlot} saving={update.isPending} onGenerate={startImage} onUpload={upload} onPatch={patch} />}
                  {step === "snid" && <FormatsPanel campaign={data.campaign} canEdit={canEdit} saving={update.isPending} onPatch={patch} />}
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
