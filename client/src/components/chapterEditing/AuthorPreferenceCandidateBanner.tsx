import { Check, Sparkles, Undo2, X } from "lucide-react";
import type {
  AuthorPreferenceCandidate,
  ConfirmedAuthorPreferenceRule,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

export interface AuthorPreferenceCandidateBannerProps {
  candidates: ReadonlyArray<AuthorPreferenceCandidate>;
  recentlyConfirmed?: ReadonlyArray<ConfirmedAuthorPreferenceRule>;
  isConfirming?: boolean;
  isRevoking?: boolean;
  onConfirm: (candidate: AuthorPreferenceCandidate) => void;
  onDismiss: (candidate: AuthorPreferenceCandidate) => void;
  onRevoke?: (ruleId: string) => void;
  onDismissConfirmed?: (ruleId: string) => void;
}

export function AuthorPreferenceCandidateBanner({
  candidates,
  recentlyConfirmed = [],
  isConfirming = false,
  isRevoking = false,
  onConfirm,
  onDismiss,
  onRevoke,
  onDismissConfirmed,
}: AuthorPreferenceCandidateBannerProps) {
  const { t } = useTranslation(["chapterEditor", "directorNext"]);

  if (candidates.length === 0 && recentlyConfirmed.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="author-preference-candidate-banner"
      className="shrink-0 space-y-2 border-b border-primary/20 bg-muted/35 px-4 py-2.5 text-xs"
    >
      {candidates.map((candidate) => (
        <div
          key={`${candidate.dimension}:${candidate.title}:${candidate.ruleStatement}`}
          className="flex flex-wrap items-start justify-between gap-3"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span className="font-medium text-foreground">
                {t("preferenceProposal.heading")}
              </span>
              <span className="rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {t(`readerStudio.preferences.dimensions.${candidate.dimension}`, { ns: "directorNext" })}
              </span>
              <span className="font-medium text-foreground">{candidate.title}</span>
            </div>
            <p className="leading-5 text-muted-foreground">{candidate.ruleStatement}</p>
            {candidate.possibleExceptionHint ? (
              <p className="text-[11px] leading-4 text-muted-foreground">
                {t("preferenceProposal.exceptionHint", { hint: candidate.possibleExceptionHint })}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 px-2.5 text-xs"
              disabled={isConfirming}
              onClick={() => onConfirm(candidate)}
            >
              <Check aria-hidden="true" className="size-3.5" />
              <span>{t("preferenceProposal.confirmAction")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground"
              disabled={isConfirming}
              onClick={() => onDismiss(candidate)}
            >
              {t("preferenceProposal.ignoreAction")}
            </Button>
          </div>
        </div>
      ))}

      {recentlyConfirmed.map((rule) => (
        <div
          key={rule.id}
          className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground"
        >
          <p className="min-w-0 flex-1 leading-5">
            {t("preferenceProposal.enabledSummary", { title: rule.title })}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {onRevoke ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-foreground"
                disabled={isRevoking}
                onClick={() => onRevoke(rule.id)}
              >
                <Undo2 aria-hidden="true" className="size-3.5" />
                <span>{t("preferenceProposal.revokeAction")}</span>
              </Button>
            ) : null}
            {onDismissConfirmed ? (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground"
                aria-label={t("preferenceProposal.closeNotice")}
                onClick={() => onDismissConfirmed(rule.id)}
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
