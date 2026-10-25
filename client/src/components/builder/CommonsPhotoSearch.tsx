import { useState } from "react";
import { Camera, Loader2, Plus, Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useT } from "@/lib/i18n";

type Props = { projectId: number; canEdit: boolean; onAdded: (label: string) => Promise<void> | void; onError: (message: string) => void };

/** Standard Wikimedia thumbnail steps render fast; the API hands us a 1920 px URL, the grid only needs 320. */
const smallThumb = (url: string) => url.replace(/\/\d+px-/, "/320px-");

export function CommonsPhotoSearch({ projectId, canEdit, onAdded, onError }: Props) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const search = trpc.visualAssets.searchPhotos.useQuery({ query: submitted }, { enabled: submitted.length >= 2, retry: false, staleTime: 5 * 60_000 });
  const add = trpc.visualAssets.addPhoto.useMutation();
  const results = search.data ?? [];
  const addPhoto = async (title: string, usage?: "hero" | "atmosphere") => {
    if (!canEdit || adding) return;
    setAdding(title);
    try {
      const asset = await add.mutateAsync({ projectId, title, usage });
      await onAdded(asset.label);
    } catch (error) {
      onError(error instanceof Error ? error.message : t("Ekki tókst að bæta myndinni við.", "Could not add the photo."));
    } finally {
      setAdding(null);
    }
  };
  return (
    <div className="commons-search" aria-labelledby="commons-title">
      <h4 id="commons-title"><Camera size={14} aria-hidden="true" /> {t("Raunverulegar ljósmyndir · Wikimedia Commons", "Real photographs · Wikimedia Commons")}</h4>
      <p>{t("Ókeypis og án inneignar. Aðeins myndir með leyfi sem leyfir atvinnunotkun (CC0, CC BY, CC BY-SA). Heimildarlínan birtist sjálfkrafa á síðunni.", "Free, no credits. Only photos with a licence that allows commercial use (CC0, CC BY, CC BY-SA). The credit line is printed on the site automatically.")}</p>
      <form className="commons-form" onSubmit={event => { event.preventDefault(); setSubmitted(query.trim()); }}>
        <input value={query} onChange={event => setQuery(event.target.value)} maxLength={120} placeholder={t("t.d. Reykjavík, Goðafoss, arkitektúr", "e.g. Reykjavik, Godafoss, architecture")} aria-label={t("Leita að ljósmynd", "Search for a photo")} />
        <button type="submit" className="text-button" disabled={query.trim().length < 2 || search.isFetching}>
          {search.isFetching ? <Loader2 size={13} className="spin" /> : <Search size={13} />} {t("Leita", "Search")}
        </button>
      </form>
      {search.error && <p className="design-message error" role="alert">{search.error.message}</p>}
      {submitted && !search.isFetching && !search.error && results.length === 0 && <p className="design-message info">{t("Engar nothæfar myndir fundust. Prófaðu ensku (t.d. „waterfall Iceland“).", "No usable photos found. Try another search term.")}</p>}
      {results.length > 0 && (
        <div className="commons-grid">
          {results.map(photo => (
            <figure key={photo.title} className="commons-tile">
              <img src={smallThumb(photo.thumbUrl)} alt={photo.description} loading="lazy" referrerPolicy="no-referrer" />
              <figcaption>
                <small>{photo.credit.author.slice(0, 40)} · {photo.credit.license}</small>
                <span className="commons-actions">
                  <button type="button" className="text-button" disabled={!canEdit || Boolean(adding)} onClick={() => void addPhoto(photo.title, "hero")}>
                    {adding === photo.title ? <Loader2 size={12} className="spin" /> : <Plus size={12} />} {t("Sem hetjumynd", "As hero")}
                  </button>
                  <button type="button" className="text-button" disabled={!canEdit || Boolean(adding)} onClick={() => void addPhoto(photo.title)}>
                    {t("Bæta við", "Add")}
                  </button>
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
