import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import type {
  ChapterEditorSelectionRange,
  ChapterEditorShellProps,
} from "./chapterEditorTypes";

interface ChapterEditorFocusBannerProps {
  initialImpact?: ChapterEditorShellProps["initialImpact"];
  initialRevisionFocus?: ChapterEditorShellProps["initialRevisionFocus"];
  showRevisionFocusBanner: boolean;
  activeRevisionFocusParagraph: number | null;
  selection: ChapterEditorSelectionRange | null;
  isSessionIdle: boolean;
  isBusy: boolean;
  isChapterLocked: boolean;
  revisionInstruction: string;
  onRunQuickRewrite: (instruction: string, selection: ChapterEditorSelectionRange) => void;
  onDismissRevisionFocus: (key: string) => void;
}

export function ChapterEditorFocusBanner(props: ChapterEditorFocusBannerProps) {
  const { t } = useUiTranslation(["chapterEditor", "directorNext", "common"]);
  const {
    initialImpact,
    initialRevisionFocus,
    showRevisionFocusBanner,
    activeRevisionFocusParagraph,
    selection,
    isSessionIdle,
    isBusy,
    isChapterLocked,
    revisionInstruction,
    onRunQuickRewrite,
    onDismissRevisionFocus,
  } = props;

  if (initialImpact) {
    return (
      <div className="shrink-0 px-4 pt-3">
        <div role="status" className="mx-auto flex max-w-[50rem] flex-col gap-1 rounded-lg border-l-2 border-primary/70 bg-primary/5 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium text-foreground">
              {initialImpact.source === "book_edit" ? t("reviewBookEditImpact") : t("reviewCharacterImpact")}
            </span>
            <span className="text-muted-foreground">{t("impactParagraph", { paragraph: initialImpact.paragraph })}</span>
            {initialImpact.queueRemaining && initialImpact.queueRemaining > 1 ? (
              <span className="text-muted-foreground">
                {t("impactQueueRemaining", { count: initialImpact.queueRemaining })}
              </span>
            ) : null}
          </div>
          {initialImpact.reason ? (
            <p className="line-clamp-2 leading-5 text-muted-foreground">{initialImpact.reason}</p>
          ) : null}
        </div>
      </div>
    );
  }

  if (showRevisionFocusBanner && initialRevisionFocus) {
    return (
      <div className="shrink-0 px-4 pt-3">
        <div role="status" className="mx-auto flex max-w-[50rem] items-start justify-between gap-3 rounded-lg border-l-2 border-primary/70 bg-primary/5 px-3.5 py-2.5 text-xs">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">{initialRevisionFocus.title}</span>
              {activeRevisionFocusParagraph ? (
                <span className="text-muted-foreground">
                  {t("impactParagraph", { paragraph: activeRevisionFocusParagraph })}
                </span>
              ) : null}
            </div>
            {initialRevisionFocus.detail ? (
              <p className="line-clamp-2 leading-5 text-muted-foreground">{initialRevisionFocus.detail}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {initialRevisionFocus.instruction.trim() && selection && isSessionIdle ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-primary/40 bg-background px-2.5 text-xs text-primary hover:bg-primary/10"
                disabled={isBusy || isChapterLocked}
                onClick={() => onRunQuickRewrite(
                  revisionInstruction.trim() || initialRevisionFocus.instruction.trim(),
                  selection,
                )}
              >
                {uiI18n.t("batchStageSummary.editorRunQuickRewrite", { ns: "directorNext" })}
              </Button>
            ) : null}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-7 w-7 text-muted-foreground"
              aria-label={uiI18n.t("closeDialog", { ns: "chapterEditor" })}
              onClick={() => onDismissRevisionFocus(initialRevisionFocus.key)}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
