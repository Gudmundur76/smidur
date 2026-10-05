import { useMemo, useState } from "react";
import { CircleHelp, Sparkles } from "lucide-react";
import { useParams } from "wouter";
import GeneratedAppRenderer from "@/components/GeneratedAppRenderer";
import { trpc } from "@/lib/trpc";
import { appSpecSchema } from "@shared/appSpec";

export default function PublishedPreview() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [activePageId, setActivePageId] = useState<string>();
  const query = trpc.projects.shared.useQuery({ slug }, { enabled: /^[a-z0-9-]{3,80}$/.test(slug), retry: false });
  const spec = useMemo(() => {
    const parsed = query.data?.version ? appSpecSchema.safeParse(query.data.version.spec) : null;
    return parsed?.success ? parsed.data : null;
  }, [query.data?.version]);

  if (query.isLoading) return <div className="preview-loading"><div className="loading-orbit" /><span>Hleð public app…</span></div>;
  if (query.isError || !query.data || !spec) return <div className="preview-error"><CircleHelp size={24} /><h1>Þetta public app fannst ekki.</h1><p>Slóðin gæti verið útrunnin eða verkefnið ekki lengur birt.</p></div>;

  return <div className="published-shell"><header className="published-header"><div><span className="generated-brand-mark">A</span><strong>{query.data.project.name}</strong></div><span className="published-badge"><Sparkles size={13} /> Published með Amplify</span></header><main className="published-main"><GeneratedAppRenderer spec={spec} projectId={0} projectName={query.data.project.name} activePageId={activePageId} onPageChange={setActivePageId} readOnly /></main><footer className="published-footer">Byggt með Amplify · Public preview</footer></div>;
}
