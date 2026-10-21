import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { useRef, useState } from "react";
import { trpc } from "@/lib/trpc";

type Colour = { name: string; hex: string; image?: string };
type Feature = { label: string; text: string; x: number; y: number };
const PRESET = ["#E0622A", "#7FB7C9", "#4d6b50", "#C9A24B", "#E8E1D1"];

/** Downscale to <=1000 px JPEG in the browser so the upload stays small. */
function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1000 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read that image.")); };
    img.src = url;
  });
}

const S = {
  page: { minHeight: "100vh", background: "#1E2B1F", color: "#E8E1D1", padding: "20px 16px 60px", fontFamily: "system-ui, sans-serif" } as const,
  wrap: { maxWidth: 980, margin: "0 auto", display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))" } as const,
  card: { background: "#0d130e", border: "1px solid #E8E1D133", borderRadius: 14, padding: 16 } as const,
  input: { width: "100%", background: "#1E2B1F", color: "#E8E1D1", border: "1px solid #E8E1D144", borderRadius: 8, padding: "10px 12px", fontSize: 16, marginBottom: 8 } as const,
  btn: { background: "#E0622A", color: "#fff", border: 0, borderRadius: 999, padding: "12px 22px", fontWeight: 800, fontSize: 16, minHeight: 46 } as const,
  ghost: { background: "transparent", color: "#E8E1D1", border: "1px solid #E8E1D155", borderRadius: 999, padding: "8px 14px", fontSize: 14 } as const,
  label: { fontSize: 12, letterSpacing: ".12em", textTransform: "uppercase", color: "#C9A24B", margin: "10px 0 4px", display: "block" } as const,
};

export function GameAdCard({ projectId }: { projectId?: number }) {
  const projects = trpc.projects.list.useQuery(undefined, { retry: false });
  const [pid, setPid] = useState(projectId ? String(projectId) : "");
  const [url, setUrl] = useState("https://");
  const [cta, setCta] = useState("Play free");
  const [secs, setSecs] = useState(25);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const list = (projects.data ?? []) as { id: number; name: string }[];
  async function build() {
    setBusy(true); setMsg("");
    try {
      const r = await fetch(`/api/playable/game/${pid}?` + new URLSearchParams({ clickUrl: url, cta, seconds: String(secs) }), { credentials: "include" });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "Could not build the ad.");
      const bin = Uint8Array.from(atob(j.zipBase64), c => c.charCodeAt(0));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bin], { type: "application/zip" })); a.download = j.fileName; a.click();
      setMsg(`Done: ${(j.bytes / 1048576).toFixed(1)} MB. ${[...(j.notes ?? []), ...(j.warnings ?? [])].join(" ")}`);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not build the ad."); }
    setBusy(false);
  }
  return (
    <div style={S.card}>
      <h2 style={{ marginTop: 0, fontSize: 20 }}>Ad from one of your games</h2>
      <p style={{ fontSize: 14, opacity: 0.8, marginTop: 0 }}>The viewer plays the real game for a few seconds, then taps through to your link. Saving and online play are switched off inside the ad. Games are heavy: check each network's size limit.</p>
      {!projectId && <span style={S.label}>Game</span>}
      {projectId ? <p style={{ marginTop: 0, fontWeight: 700 }}>{list.find(p => p.id === projectId)?.name ?? "This game"}</p> : null}
      <select hidden={Boolean(projectId)} style={S.input} value={pid} onChange={e => setPid(e.target.value)}>
        <option value="">Choose a game…</option>
        {list.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <span style={S.label}>Where the button goes</span>
      <input style={S.input} placeholder="https://…" value={url} onChange={e => setUrl(e.target.value)} />
      <input style={S.input} placeholder="Button text" maxLength={24} value={cta} onChange={e => setCta(e.target.value)} />
      <span style={S.label}>Preview length: {secs}s</span>
      <input type="range" min={10} max={60} value={secs} onChange={e => setSecs(+e.target.value)} style={{ width: "100%" }} />
      <div style={{ marginTop: 12 }}><button style={{ ...S.btn, opacity: pid && !busy ? 1 : 0.5 }} disabled={!pid || busy} onClick={build}>{busy ? "Building…" : "Build game ad"}</button></div>
      {msg && <p style={{ fontSize: 14, marginBottom: 0 }}>{msg}</p>}
    </div>
  );
}
function AdsBody({ embedded = false, projectId, game = false }: { embedded?: boolean; projectId?: number; game?: boolean }) {
  const auth = useAuth();
  const [brand, setBrand] = useState("");
  const [product, setProduct] = useState("");
  const [price, setPrice] = useState("");
  const [cta, setCta] = useState("Get yours");
  const [clickUrl, setClickUrl] = useState("https://");
  const [colours, setColours] = useState<Colour[]>([{ name: "Colour 1", hex: PRESET[0] }]);
  const [features, setFeatures] = useState<Feature[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ html: string; zipBase64: string; bytes: number } | null>(null);
  const fileRefs = useRef<(HTMLInputElement | null)[]>([]);

  if (auth.loading) return <div style={S.page}>Loading…</div>;
  if (!auth.user) {
    return (
      <div style={S.page}><div style={{ ...S.card, maxWidth: 520, margin: "60px auto" }}>
        <h1 style={{ marginTop: 0 }}>Playable product ads</h1>
        <p>Sign in to build a playable ad from your product photos.</p>
        <button style={S.btn} onClick={() => startLogin("/ads")}>Sign in</button>
      </div></div>
    );
  }

  const first = colours[0]?.image;
  const setColour = (i: number, patch: Partial<Colour>) => setColours(cs => cs.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const placeDot = (e: React.MouseEvent<HTMLDivElement>) => {
    if (features.length >= 4) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * 100), y = Math.round(((e.clientY - r.top) / r.height) * 100);
    setFeatures(f => [...f, { label: `Feature ${f.length + 1}`, text: "Describe it in one sentence.", x, y }]);
  };

  const ready = brand && product && /^https?:\/\/.+\..+/.test(clickUrl) && colours.every(c => c.image) && features.length > 0;
  const build = async () => {
    setBusy(true); setError(null); setResult(null);
    try {
      const res = await fetch("/api/playable/product", {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ brand, product, price: price || undefined, cta, clickUrl, features,
          colors: colours.map(c => ({ name: c.name, hex: c.hex, imageData: c.image })) }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Could not build the ad.");
      setResult(data);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not build the ad."); }
    finally { setBusy(false); }
  };
  const download = () => {
    if (!result) return;
    const bytes = Uint8Array.from(atob(result.zipBase64), ch => ch.charCodeAt(0));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
    a.download = `${(brand + "-" + product).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-playable.zip`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div style={embedded ? { color: "#E8E1D1", padding: 16, fontFamily: "system-ui, sans-serif" } : S.page}>
      {embedded && <h2 style={{ margin: "0 0 6px" }}>Playable ads</h2>}
      {!embedded && <h1 style={{ maxWidth: 980, margin: "0 auto 4px" }}>Playable product ad</h1>}
      {!embedded && <p style={{ maxWidth: 980, margin: "0 auto 18px", opacity: 0.8 }}>
        One photo per colour. Viewers pick a colour, tap dots to read features, then tap your button. Early version: tested with simulated ad-network calls, not yet inside live networks.
      </p>}
      <div style={S.wrap}>
        {(!embedded || game) && <GameAdCard projectId={embedded ? projectId : undefined} />}
        <div style={S.card}>
          <span style={S.label}>Brand and product</span>
          <input style={S.input} placeholder="Brand" maxLength={40} value={brand} onChange={e => setBrand(e.target.value)} />
          <input style={S.input} placeholder="Product name" maxLength={60} value={product} onChange={e => setProduct(e.target.value)} />
          <input style={S.input} placeholder="Price (optional), e.g. $149" maxLength={16} value={price} onChange={e => setPrice(e.target.value)} />
          <input style={S.input} placeholder="Button text" maxLength={24} value={cta} onChange={e => setCta(e.target.value)} />
          <input style={S.input} placeholder="Link when tapped (https://…)" maxLength={500} value={clickUrl} onChange={e => setClickUrl(e.target.value)} />
          <span style={S.label}>Colours and photos (1 to 5)</span>
          {colours.map((c, i) => (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
              <input type="color" value={c.hex} onChange={e => setColour(i, { hex: e.target.value })} style={{ width: 44, height: 44, border: 0, background: "none" }} aria-label="Swatch colour" />
              <input style={{ ...S.input, marginBottom: 0 }} maxLength={24} value={c.name} onChange={e => setColour(i, { name: e.target.value })} aria-label="Colour name" />
              <input ref={el => { fileRefs.current[i] = el; }} type="file" accept="image/png,image/jpeg,image/webp" hidden
                onChange={async e => { const f = e.target.files?.[0]; if (f) { try { setColour(i, { image: await readImage(f) }); } catch (err) { setError((err as Error).message); } } }} />
              <button type="button" style={S.ghost} onClick={() => fileRefs.current[i]?.click()}>{c.image ? "Change" : "Photo"}</button>
              {colours.length > 1 && <button type="button" style={S.ghost} aria-label="Remove colour" onClick={() => setColours(cs => cs.filter((_, k) => k !== i))}>×</button>}
            </div>
          ))}
          {colours.length < 5 && <button type="button" style={S.ghost} onClick={() => setColours(cs => [...cs, { name: `Colour ${cs.length + 1}`, hex: PRESET[cs.length % 5] }])}>Add colour</button>}
        </div>

        <div style={S.card}>
          <span style={S.label}>Feature dots (tap the photo to place, max 4)</span>
          {first ? (
            <div onClick={placeDot} style={{ position: "relative", cursor: "crosshair", lineHeight: 0, marginBottom: 10 }}>
              <img src={first} alt="" style={{ width: "100%", borderRadius: 10, background: "#1E2B1F" }} />
              {features.map((f, i) => (
                <span key={i} style={{ position: "absolute", left: `${f.x}%`, top: `${f.y}%`, width: 22, height: 22, margin: "-11px 0 0 -11px", borderRadius: "50%", background: "#E0622A", color: "#fff", fontSize: 12, lineHeight: "22px", textAlign: "center", fontWeight: 800 }}>{i + 1}</span>
              ))}
            </div>
          ) : <p style={{ opacity: 0.7 }}>Add a photo for the first colour to place dots.</p>}
          {features.map((f, i) => (
            <div key={i} style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", gap: 8 }}>
                <input style={{ ...S.input, marginBottom: 4 }} maxLength={28} value={f.label} onChange={e => setFeatures(fs => fs.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} aria-label={`Feature ${i + 1} title`} />
                <button type="button" style={{ ...S.ghost, height: 44 }} aria-label="Remove dot" onClick={() => setFeatures(fs => fs.filter((_, k) => k !== i))}>×</button>
              </div>
              <input style={S.input} maxLength={120} value={f.text} onChange={e => setFeatures(fs => fs.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} aria-label={`Feature ${i + 1} text`} />
            </div>
          ))}
          <button type="button" style={{ ...S.btn, opacity: ready && !busy ? 1 : 0.5 }} disabled={!ready || busy} onClick={build}>{busy ? "Building…" : "Build ad"}</button>
          {!ready && <p style={{ fontSize: 13, opacity: 0.7 }}>Needs brand, product, a valid link, a photo for every colour and at least one dot.</p>}
          {error && <p role="alert" style={{ color: "#ff9d7a" }}>{error}</p>}
        </div>

        {result && (
          <div style={{ ...S.card, gridColumn: "1 / -1", textAlign: "center" }}>
            <iframe title="Ad preview" sandbox="allow-scripts" srcDoc={result.html} style={{ width: 340, maxWidth: "100%", height: 600, border: "1px solid #E8E1D133", borderRadius: 12, background: "#0d130e" }} />
            <p>{Math.round(result.bytes / 1024)} KB, single file. The zip holds playable.html (Meta, Google, AppLovin, Mintegral, Unity), a TikTok folder and a README.</p>
            <button style={S.btn} onClick={download}>Download zip</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function AdsPanel({ projectId, game }: { projectId: number; game: boolean }) {
  return <AdsBody embedded projectId={projectId} game={game} />;
}
export default function PlayableAds() {
  return <AdsBody />;
}
