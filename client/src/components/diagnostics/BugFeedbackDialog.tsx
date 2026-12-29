import { useEffect, useState } from "react";
import { DIAGNOSTICS_FEEDBACK_LIMITS } from "@ai-novel/shared/diagnostics";
import { Copy, ExternalLink, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { exportDiagnosticsReport, submitBugFeedback } from "@/api/settings";
import { copyTextToClipboard, openGithubBugIssueWithReport } from "@/lib/diagnosticsFeedback";

export interface BugFeedbackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source?: string;
  associatedEventId?: string | null;
  initialHint?: string;
}

export function BugFeedbackDialog({
  open,
  onOpenChange,
  source = "in_app_bug_form",
  associatedEventId = null,
  initialHint,
}: BugFeedbackDialogProps) {
  const { t, i18n } = useTranslation("settingsPages");
  const [description, setDescription] = useState("");
  const [contact, setContact] = useState("");
  const [includeSummary, setIncludeSummary] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCopying, setIsCopying] = useState(false);
  const [isOpeningGithub, setIsOpeningGithub] = useState(false);

  useEffect(() => {
    if (open) {
      setValidationError(null);
      setSubmitError(null);
      setNotConfigured(false);
    }
  }, [open]);

  const trimmedLength = description.trim().length;
  const maxLen = DIAGNOSTICS_FEEDBACK_LIMITS.maxDescriptionLength;
  const minLen = DIAGNOSTICS_FEEDBACK_LIMITS.minDescriptionLength;
  const locale = i18n.language === "en" ? "en" : "zh-CN";

  const handleCopyReport = async () => {
    if (isCopying) return;
    setIsCopying(true);
    try {
      const markdown = await exportDiagnosticsReport();
      await copyTextToClipboard(markdown);
      toast.success(t("diagnosticsCopySuccess"));
    } catch {
      toast.error(t("diagnosticsCopyFailed"));
    } finally {
      setIsCopying(false);
    }
  };

  const handleOpenGithub = async () => {
    if (isOpeningGithub) return;
    setIsOpeningGithub(true);
    try {
      const result = await openGithubBugIssueWithReport({
        title: description.trim().slice(0, 72) || initialHint,
        summaryHint: initialHint,
        locale,
      });
      if (!result.opened) {
        toast.error(t("diagnosticsGithubOpenFailed"));
      } else if (result.copied) {
        toast.success(t("diagnosticsGithubOpenedCopied"));
      } else {
        toast.warning(t("diagnosticsGithubOpenedCopyFailed"));
      }
    } catch {
      toast.error(t("diagnosticsGithubOpenFailed"));
    } finally {
      setIsOpeningGithub(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmed = description.trim();
    if (trimmed.length < minLen) {
      setValidationError(t("bugFeedbackDescriptionTooShort", { min: minLen }));
      return;
    }
    if (trimmed.length > maxLen) {
      setValidationError(t("bugFeedbackDescriptionTooLong", { max: maxLen }));
      return;
    }

    setValidationError(null);
    setSubmitError(null);
    setNotConfigured(false);
    setIsSubmitting(true);
    try {
      const response = await submitBugFeedback({
        description: trimmed,
        ...(contact.trim() ? { contact: contact.trim() } : {}),
        includeDiagnosticsSummary: includeSummary,
        source,
        associatedEventId,
      });
      const result = response.data;
      if (result?.sent) {
        toast.success(t("bugFeedbackSubmitSuccess"));
        setDescription("");
        setContact("");
        setIncludeSummary(true);
        onOpenChange(false);
        return;
      }
      if (result?.reason === "sentry_not_configured") {
        setNotConfigured(true);
        return;
      }
      setSubmitError(t("bugFeedbackSubmitFailed"));
    } catch (error) {
      setSubmitError(error instanceof Error && error.message ? error.message : t("bugFeedbackSubmitFailed"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        className="max-w-lg"
        title={t("bugFeedbackDialogTitle")}
        description={t("bugFeedbackDialogDescription")}
        footer={(
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isOpeningGithub}
              onClick={() => void handleOpenGithub()}
            >
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {isOpeningGithub ? t("diagnosticsGithubOpening") : t("bugFeedbackCopyAndGithub")}
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => onOpenChange(false)}
              >
                {t("bugFeedbackCancelButton")}
              </Button>
              <Button
                type="submit"
                form="in-app-bug-feedback-form"
                disabled={isSubmitting}
              >
                {isSubmitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {isSubmitting ? t("bugFeedbackSubmitting") : t("bugFeedbackSubmitButton")}
              </Button>
            </div>
          </div>
        )}
      >
        <form id="in-app-bug-feedback-form" className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:text-amber-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("bugFeedbackPrivacyNotice")}</span>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg bg-muted/50 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{t("bugFeedbackPurposeNotice")}</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="bug-feedback-description" className="text-sm font-medium text-foreground">
                {t("bugFeedbackDescriptionLabel")}
              </label>
              <span className={`text-xs tabular-nums ${trimmedLength > maxLen ? "text-destructive" : "text-muted-foreground"}`}>
                {t("bugFeedbackCharCount", { count: trimmedLength, max: maxLen })}
              </span>
            </div>
            <textarea
              id="bug-feedback-description"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                if (validationError) setValidationError(null);
                if (submitError) setSubmitError(null);
              }}
              placeholder={t("bugFeedbackDescriptionPlaceholder")}
              maxLength={maxLen}
              rows={5}
              required
              disabled={isSubmitting}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            />
            {validationError ? (
              <p role="alert" className="text-xs text-destructive">{validationError}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="bug-feedback-contact" className="text-sm font-medium text-foreground">
              {t("bugFeedbackContactLabel")}
            </label>
            <Input
              id="bug-feedback-contact"
              type="text"
              value={contact}
              onChange={(event) => setContact(event.target.value)}
              placeholder={t("bugFeedbackContactPlaceholder")}
              maxLength={DIAGNOSTICS_FEEDBACK_LIMITS.maxContactLength}
              disabled={isSubmitting}
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-muted/40 px-3.5 py-2.5">
            <input
              type="checkbox"
              checked={includeSummary}
              onChange={(event) => setIncludeSummary(event.target.checked)}
              disabled={isSubmitting}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-primary"
            />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-xs font-medium text-foreground">
                {t("bugFeedbackIncludeSummaryLabel")}
              </span>
              <span className="block text-xs leading-relaxed text-muted-foreground">
                {t("bugFeedbackIncludeSummaryHint")}
              </span>
            </span>
          </label>

          {notConfigured ? (
            <div role="status" className="space-y-2.5 rounded-lg bg-muted/55 px-3.5 py-3 text-xs leading-relaxed">
              <p className="font-medium text-foreground">{t("bugFeedbackNotConfiguredTitle")}</p>
              <p className="text-muted-foreground">{t("bugFeedbackNotConfiguredBody")}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isCopying}
                  onClick={() => void handleCopyReport()}
                >
                  <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {isCopying ? t("diagnosticsCopying") : t("diagnosticsCopyButton")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isOpeningGithub}
                  onClick={() => void handleOpenGithub()}
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {isOpeningGithub ? t("diagnosticsGithubOpening") : t("diagnosticsGithubIssueButton")}
                </Button>
              </div>
            </div>
          ) : null}

          {submitError ? (
            <p role="alert" className="text-xs text-destructive">{submitError}</p>
          ) : null}
        </form>
      </AppDialogContent>
    </Dialog>
  );
}
