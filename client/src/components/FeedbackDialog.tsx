import { useState, type FormEvent } from "react";
import { Bug, Check, CircleHelp, Lightbulb, MessageCircle, Send } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { pick, type Bi } from "@/components/home/homeData";
import { startLogin } from "@/const";
import { useLang, useT } from "@/lib/i18n";
import { trpc } from "@/lib/trpc";

type FeedbackCategory = "bug" | "idea" | "question" | "other";

const CATEGORIES: { id: FeedbackCategory; label: Bi; hint: Bi; Icon: typeof Bug }[] = [
  { id: "bug", label: { is: "Villa", en: "Bug" }, hint: { is: "Eitthvað virkar ekki", en: "Something isn't working" }, Icon: Bug },
  { id: "idea", label: { is: "Hugmynd", en: "Idea" }, hint: { is: "Eitthvað sem vantar", en: "Something that's missing" }, Icon: Lightbulb },
  { id: "question", label: { is: "Spurning", en: "Question" }, hint: { is: "Eitthvað er óljóst", en: "Something is unclear" }, Icon: CircleHelp },
  { id: "other", label: { is: "Annað", en: "Other" }, hint: { is: "Allt hitt", en: "Everything else" }, Icon: MessageCircle },
];

const MAX_LENGTH = 2000;
const SAFE_PATH = /^\/(?!\/)[A-Za-z0-9/_\-.]*$/;

type FeedbackDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAuthenticated: boolean;
  projectId?: number;
  onLogin?: () => void;
};

export function FeedbackDialog({ open, onOpenChange, isAuthenticated, projectId, onLogin }: FeedbackDialogProps) {
  const t = useT();
  const { lang } = useLang();
  const [category, setCategory] = useState<FeedbackCategory>("idea");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const submit = trpc.feedback.submit.useMutation({
    onSuccess: () => {
      setMessage("");
      setError("");
    },
    onError: failure => {
      const code = failure.data?.code;
      if (code === "TOO_MANY_REQUESTS" || code === "FORBIDDEN") setError(failure.message);
      else if (code === "BAD_REQUEST") setError(t("Athugaðu textann — hann þarf að vera 5 til 2.000 stafir.", "Check the text — it must be 5 to 2,000 characters."));
      else if (code !== "UNAUTHORIZED") setError(t("Ekki tókst að senda ábendinguna. Prófaðu aftur.", "Couldn't send your feedback. Try again."));
    },
  });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      submit.reset();
      setError("");
    }
    onOpenChange(next);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 5) {
      setError(t("Skrifaðu að minnsta kosti 5 stafi.", "Write at least 5 characters."));
      return;
    }
    const pagePath = typeof window !== "undefined" && SAFE_PATH.test(window.location.pathname) ? window.location.pathname : undefined;
    submit.mutate({ category, message: trimmed, pagePath, projectId });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="feedback-dialog">
        <span className="feedback-kicker">Amplify beta</span>
        <DialogTitle className="feedback-title">{t("Segðu okkur hvað má", "Tell us what could")} <em>{t("verða betra.", "be better.")}</em></DialogTitle>
        <DialogDescription className="feedback-lede">
          {t("Hver ábending fer beint til teymisins og er vistuð með verkefninu sem þú ert að vinna í.", "Every piece of feedback goes straight to the team and is saved with the project you're working on.")}
        </DialogDescription>

        {!isAuthenticated ? (
          <div className="feedback-login">
            <p>{t("Skráðu þig inn svo við getum svarað þér og tengt ábendinguna réttu verkefni.", "Sign in so we can reply and attach your feedback to the right project.")}</p>
            <button type="button" className="build-btn" onClick={() => (onLogin ? onLogin() : startLogin())}>{t("Skrá inn", "Sign in")}</button>
          </div>
        ) : submit.isSuccess ? (
          <div className="feedback-success" role="status" aria-live="polite">
            <Check size={18} />
            <div>
              <strong>{t("Takk — ábendingin er komin til okkar.", "Thanks — your feedback has reached us.")}</strong>
              <span>{t(`Hún er skráð sem #${submit.data.id}. Við förum yfir hana í næstu yfirferð.`, `It's logged as #${submit.data.id}. We'll review it in the next pass.`)}</span>
            </div>
            <button type="button" className="preview-btn" onClick={() => submit.reset()}>{t("Senda aðra", "Send another")}</button>
          </div>
        ) : (
          <form className="feedback-form" onSubmit={handleSubmit}>
            <fieldset className="feedback-categories">
              <legend>{t("Hvers konar ábending?", "What kind of feedback?")}</legend>
              {CATEGORIES.map(({ id, label, hint, Icon }) => (
                <label key={id} className={category === id ? "selected" : ""}>
                  <input type="radio" name="feedback-category" value={id} checked={category === id} onChange={() => setCategory(id)} />
                  <Icon size={15} aria-hidden="true" />
                  <strong>{pick(label, lang)}</strong>
                  <small>{pick(hint, lang)}</small>
                </label>
              ))}
            </fieldset>
            <label className="feedback-message">
              <span>{t("Ábendingin þín", "Your feedback")}</span>
              <textarea
                value={message}
                onChange={event => { setMessage(event.target.value); if (error) setError(""); }}
                maxLength={MAX_LENGTH}
                rows={5}
                placeholder={t("Til dæmis: Þegar ég ýti á Byggja gerist ekkert í Safari…", "For example: Nothing happens in Safari when I press Build…")}
                aria-invalid={Boolean(error)}
                aria-describedby="feedback-help"
              />
            </label>
            <div className="feedback-footer">
              <span id="feedback-help" className={error ? "feedback-error" : "feedback-count"} role={error ? "alert" : undefined}>
                {error || `${message.trim().length} / ${MAX_LENGTH}`}
              </span>
              <button type="submit" className="build-btn" disabled={submit.isPending}>
                {submit.isPending ? t("Sendi…", "Sending…") : <>{t("Senda ábendingu", "Send feedback")} <Send size={14} /></>}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
