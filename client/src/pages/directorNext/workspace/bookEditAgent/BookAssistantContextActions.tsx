import { BookOpenCheck, Compass, Eye, GitBranch, ListChecks, Sparkles, Users, Wand2 } from "lucide-react";
import { useTranslation } from "@/i18n";
import type { WorkspaceFocusContext } from "../workspaceFocus";

import type { StudioTabKey } from "../studio/studioLocalCache";

export type AssistantStudioQuickTab = StudioTabKey;

interface BookAssistantContextActionsProps {
  focusContext?: WorkspaceFocusContext | null;
  disabled?: boolean;
  onPrefillPrompt: (prompt: string) => void;
  onInspectChapter?: (chapterId: string) => void;
  onOpenChapterReader?: (chapterId: string) => void;
  onOpenStudioTab?: (tab: AssistantStudioQuickTab) => void;
}

export function BookAssistantContextActions({
  focusContext,
  disabled = false,
  onPrefillPrompt,
  onInspectChapter,
  onOpenChapterReader,
  onOpenStudioTab,
}: BookAssistantContextActionsProps) {
  const { t } = useTranslation("directorNext");

  const isReadableChapter = Boolean(
    focusContext?.kind === "chapter" && focusContext.hasProse && focusContext.chapterId,
  );
  const chapterId = focusContext?.chapterId ?? "";
  const chapterOrder = focusContext?.chapterOrder ?? 1;
  const chapterTitle = focusContext?.chapterTitle ?? "";

  const actionButtonClass =
    "inline-flex h-7 items-center gap-1.5 rounded-md bg-background/85 px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-background hover:text-primary disabled:opacity-50";

  return (
    <section
      data-assistant-context-actions
      className="shrink-0 space-y-2 border-b border-border/50 bg-muted/20 px-5 py-2.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate font-medium text-foreground/85">
          {focusContext?.label
            ? t("assistantContextHeading", { label: focusContext.label })
            : t("assistantContextGeneral")}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {isReadableChapter ? (
          <>
            {onOpenChapterReader ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onOpenChapterReader(chapterId)}
                className={actionButtonClass}
              >
                <Eye className="size-3 shrink-0 text-primary" aria-hidden="true" />
                <span>{t("assistantQuickColdRead")}</span>
              </button>
            ) : null}
            {onInspectChapter ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onInspectChapter(chapterId)}
                className={actionButtonClass}
              >
                <Wand2 className="size-3 shrink-0 text-primary" aria-hidden="true" />
                <span>{t("assistantQuickReviseChapter")}</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onPrefillPrompt(
                  t("assistantPromptDiagnoseChapter", {
                    order: chapterOrder,
                    title: chapterTitle,
                  }),
                )
              }
              className={actionButtonClass}
            >
              <Sparkles className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{t("assistantQuickDiagnoseChapter")}</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onPrefillPrompt(
                  t("assistantPromptAdjustDownstream", {
                    order: chapterOrder,
                    title: chapterTitle,
                  }),
                )
              }
              className={actionButtonClass}
            >
              <GitBranch className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{t("assistantQuickAdjustDownstream")}</span>
            </button>
          </>
        ) : (
          <>
            {focusContext?.kind === "world" || focusContext?.kind === "world_map" ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPrefillPrompt(t("assistantPromptCheckWorld"))}
                className={actionButtonClass}
              >
                <Compass className="size-3 shrink-0 text-primary" aria-hidden="true" />
                <span>{t("assistantQuickCheckWorld")}</span>
              </button>
            ) : null}
            {focusContext?.kind === "characters"
              || focusContext?.kind === "character"
              || focusContext?.kind === "character_drawer"
              || focusContext?.kind === "character_graph"
              || focusContext?.kind === "character_timeline" ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPrefillPrompt(t("assistantPromptCheckCharacters"))}
                className={actionButtonClass}
              >
                <Users className="size-3 shrink-0 text-primary" aria-hidden="true" />
                <span>{t("assistantQuickCheckCharacters")}</span>
              </button>
            ) : null}
            {focusContext?.kind === "foreshadowing" ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPrefillPrompt(t("assistantPromptCheckForeshadowing"))}
                className={actionButtonClass}
              >
                <ListChecks className="size-3 shrink-0 text-primary" aria-hidden="true" />
                <span>{t("assistantQuickCheckForeshadowing")}</span>
              </button>
            ) : null}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPrefillPrompt(t("assistantPromptAdjustOutline"))}
              className={actionButtonClass}
            >
              <Sparkles className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{t("assistantQuickAdjustOutline")}</span>
            </button>
            {onOpenStudioTab ? (
              <>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onOpenStudioTab("reader")}
                  className={actionButtonClass}
                >
                  <Eye className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span>{t("assistantQuickOpenReader")}</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onOpenStudioTab("second_draft")}
                  className={actionButtonClass}
                >
                  <BookOpenCheck className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span>{t("assistantQuickOpenSecondDraft")}</span>
                </button>
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
