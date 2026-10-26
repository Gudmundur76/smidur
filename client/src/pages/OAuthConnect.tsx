import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { useT } from "@/lib/i18n";
import { useEffect } from "react";

/** Landing page for the platform OAuth flow: signs the user in, then returns to the consent screen (/oauth/authorize?pid=…). */
export default function OAuthConnect() {
  const t = useT();
  const { isAuthenticated, loading } = useAuth();
  const pid = new URLSearchParams(window.location.search).get("pid") ?? "";
  const valid = /^[A-Za-z0-9_-]{20,40}$/.test(pid);
  const back = `/oauth/authorize?pid=${pid}`;
  useEffect(() => {
    if (valid && isAuthenticated) window.location.replace(back);
  }, [valid, isAuthenticated, back]);
  return (
    <div className="credits-page">
      <main style={{ maxWidth: 420, margin: "12vh auto", padding: 24, textAlign: "center" }}>
        <meta name="robots" content="noindex" />
        <h1>{t("Tengja Amplify við gervigreindarforrit", "Connect Amplify to an AI app")}</h1>
        {!valid ? (
          <p>{t("Þessi beiðni er ógild eða útrunnin. Byrjaðu aftur í forritinu.", "This request is invalid or has expired. Start again from your AI app.")}</p>
        ) : (
          <>
            <p>{t("Skráðu þig inn á Amplify til að halda áfram.", "Sign in to Amplify to continue.")}</p>
            <button type="button" className="btn btn-primary" disabled={loading || isAuthenticated} onClick={() => startLogin(back)}>
              {t("Skrá inn", "Sign in")}
            </button>
          </>
        )}
      </main>
    </div>
  );
}
