import { useState, type FormEvent } from "react";
import { Bug, Check, CircleHelp, Lightbulb, MessageCircle, Send } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";

type FeedbackCategory = "bug" | "idea" | "question" | "other";

const CATEGORIES: { id: FeedbackCategory; label: string; hint: string; Icon: typeof Bug }[] = [
  { id: "bug", label: "Villa", hint: "Eitthvað virkar ekki", Icon: Bug },
  { id: "idea", label: "Hugmynd", hint: "Eitthvað sem vantar", Icon: Lightbulb },
  { id: "question", label: "Spurning", hint: "Eitthvað er óljóst", Icon: CircleHelp },
  { id: "other", label: "Annað", hint: "Allt hitt", Icon: MessageCircle },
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
      else if (code === "BAD_REQUEST") setError("Athugaðu textann — hann þarf að vera 5 til 2.000 stafir.");
      else if (code !== "UNAUTHORIZED") setError("Ekki tókst að senda ábendinguna. Prófaðu aftur.");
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
      setError("Skrifaðu að minnsta kosti 5 stafi.");
      return;
    }
    const pagePath = typeof window !== "undefined" && SAFE_PATH.test(window.location.pathname) ? window.location.pathname : undefined;
    submit.mutate({ category, message: trimmed, pagePath, projectId });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="feedback-dialog">
        <span className="feedback-kicker">Amplify beta</span>
        <DialogTitle className="feedback-title">Segðu okkur hvað má <em>verða betra.</em></DialogTitle>
        <DialogDescription className="feedback-lede">
          Hver ábending fer beint til teymisins og er vistuð með verkefninu sem þú ert að vinna í.
        </DialogDescription>

        {!isAuthenticated ? (
          <div className="feedback-login">
            <p>Skráðu þig inn svo við getum svarað þér og tengt ábendinguna réttu verkefni.</p>
            <button type="button" className="build-btn" onClick={() => (onLogin ? onLogin() : startLogin())}>Skrá inn</button>
          </div>
        ) : submit.isSuccess ? (
          <div className="feedback-success" role="status" aria-live="polite">
            <Check size={18} />
            <div>
              <strong>Takk — ábendingin er komin til okkar.</strong>
              <span>Hún er skráð sem #{submit.data.id}. Við förum yfir hana í næstu yfirferð.</span>
            </div>
            <button type="button" className="preview-btn" onClick={() => submit.reset()}>Senda aðra</button>
          </div>
        ) : (
          <form className="feedback-form" onSubmit={handleSubmit}>
            <fieldset className="feedback-categories">
              <legend>Hvers konar ábending?</legend>
              {CATEGORIES.map(({ id, label, hint, Icon }) => (
                <label key={id} className={category === id ? "selected" : ""}>
                  <input type="radio" name="feedback-category" value={id} checked={category === id} onChange={() => setCategory(id)} />
                  <Icon size={15} aria-hidden="true" />
                  <strong>{label}</strong>
                  <small>{hint}</small>
                </label>
              ))}
            </fieldset>
            <label className="feedback-message">
              <span>Ábendingin þín</span>
              <textarea
                value={message}
                onChange={event => { setMessage(event.target.value); if (error) setError(""); }}
                maxLength={MAX_LENGTH}
                rows={5}
                placeholder="Til dæmis: Þegar ég ýti á Byggja gerist ekkert í Safari…"
                aria-invalid={Boolean(error)}
                aria-describedby="feedback-help"
              />
            </label>
            <div className="feedback-footer">
              <span id="feedback-help" className={error ? "feedback-error" : "feedback-count"} role={error ? "alert" : undefined}>
                {error || `${message.trim().length} / ${MAX_LENGTH}`}
              </span>
              <button type="submit" className="build-btn" disabled={submit.isPending}>
                {submit.isPending ? "Sendi…" : <>Senda ábendingu <Send size={14} /></>}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
