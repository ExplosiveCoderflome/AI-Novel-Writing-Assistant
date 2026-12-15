import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, LocateFixed, MessageCircle, Sparkles } from "lucide-react";
import type { ChapterChangeReport, ChapterChangeSyncStatus } from "@ai-novel/shared/types/director/chapterChangeReport";
import { getChapterChangeReport } from "@/api/directorNext";
import { Button } from "@/components/ui/button";
import { formatNumber, getLocale, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

function syncStatusLabel(status: ChapterChangeSyncStatus): string {
  if (status === "complete") return uiI18n.t("dialogueAndChanges.syncStatusComplete", { ns: "directorNext" });
  if (status === "syncing") return uiI18n.t("dialogueAndChanges.syncStatusSyncing", { ns: "directorNext" });
  return uiI18n.t("dialogueAndChanges.syncStatusPartial", { ns: "directorNext" });
}

export function ChapterChangeReportPanel({
  novelId,
  chapterId,
  chapterRevision,
  onLocateEvidence,
  onTalkToCharacter,
}: {
  novelId: string;
  chapterId: string;
  chapterRevision: string;
  onLocateEvidence: (quotes: string[]) => void;
  onTalkToCharacter?: (characterId: string) => void;
}) {
  useUiTranslation("directorNext");
  const [expanded, setExpanded] = useState(false);

  const reportQuery = useQuery({
    queryKey: ["director-chapter-change-report", novelId, chapterId, chapterRevision],
    queryFn: async () => {
      const response = await getChapterChangeReport(novelId, chapterId);
      if (!response.data) throw new Error(response.error || "章节变化暂不可读取。");
      return response.data;
    },
    enabled: novelId !== "preview" && Boolean(novelId && chapterId),
    retry: false,
  });

  const report: ChapterChangeReport | undefined = reportQuery.data;
  if (!report || !report.proseSaved) {
    return null;
  }

  const totalStructuredCount =
    report.counts.characterChanges
    + report.counts.relationChanges
    + report.counts.newForeshadows
    + report.counts.resolvedForeshadows
    + report.counts.resourceChanges
    + report.dialogueInfluences.length;

  const summaryCounters: string[] = [];
  if (report.counts.characterChanges > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countCharacters", { ns: "directorNext", count: report.counts.characterChanges }));
  }
  if (report.counts.relationChanges > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countRelations", { ns: "directorNext", count: report.counts.relationChanges }));
  }
  if (report.counts.newForeshadows > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countNewForeshadows", { ns: "directorNext", count: report.counts.newForeshadows }));
  }
  if (report.counts.resolvedForeshadows > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countResolvedForeshadows", { ns: "directorNext", count: report.counts.resolvedForeshadows }));
  }
  if (report.counts.resourceChanges > 0) {
    summaryCounters.push(uiI18n.t("dialogueAndChanges.countResources", { ns: "directorNext", count: report.counts.resourceChanges }));
  }

  return (
    <section
      aria-label={uiI18n.t("dialogueAndChanges.chapterChangeTitle", { ns: "directorNext", order: report.chapterOrder })}
      className="mt-10 space-y-4 border-t border-border/50 pt-6"
    >
      <div className="space-y-3 rounded-xl bg-muted/25 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h3 className="text-sm font-semibold text-foreground">
              {uiI18n.t("dialogueAndChanges.chapterChangeTitle", { ns: "directorNext", order: report.chapterOrder })}
            </h3>
            <span className="text-xs tabular-nums text-muted-foreground">
              {uiI18n.t("dialogueAndChanges.chapterWordCount", {
                ns: "directorNext",
                words: formatNumber(report.wordCount),
              })}
            </span>
          </div>
          <span
            className={`text-xs font-medium ${
              report.syncStatus === "complete"
                ? "text-primary"
                : report.syncStatus === "syncing"
                  ? "text-muted-foreground"
                  : "text-warning"
            }`}
            title={report.syncStatusMessage}
          >
            {syncStatusLabel(report.syncStatus)}
          </span>
        </div>

        {report.syncStatus !== "complete" ? (
          <p className="text-xs leading-5 text-muted-foreground">{report.syncStatusMessage}</p>
        ) : null}

        {report.syncStatus === "complete" && report.recap ? (
          <p className="text-sm leading-6 text-foreground/90">
            <span className="mr-1.5 text-xs font-medium text-muted-foreground">
              {uiI18n.t("dialogueAndChanges.storyRecapLabel", { ns: "directorNext" })}
            </span>
            {report.recap}
          </p>
        ) : null}

        {summaryCounters.length > 0 ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {summaryCounters.map((text) => (
              <span key={text} className="tabular-nums">{text}</span>
            ))}
          </div>
        ) : null}

        {report.highlights.length > 0 ? (
          <ul className="space-y-2.5 pt-1">
            {report.highlights.map((highlight) => (
              <li
                key={highlight.id}
                className={`space-y-1.5 rounded-lg px-3.5 py-2.5 text-sm ${
                  highlight.kind === "dialogue_influence"
                    ? "bg-primary/[0.07]"
                    : "bg-background/60"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    {highlight.kind === "dialogue_influence" ? (
                      <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                    ) : null}
                    {highlight.title}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {highlight.evidenceQuotes.length > 0 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-primary"
                        onClick={() => onLocateEvidence(highlight.evidenceQuotes)}
                      >
                        <LocateFixed className="mr-1 size-3" aria-hidden="true" />
                        {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                    {highlight.characterId && onTalkToCharacter ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground"
                        onClick={() => onTalkToCharacter(highlight.characterId!)}
                      >
                        <MessageCircle className="mr-1 size-3" aria-hidden="true" />
                        {uiI18n.t("dialogueAndChanges.chatWithCharacterAction", { ns: "directorNext" })}
                      </Button>
                    ) : null}
                  </div>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">{highlight.detail}</p>
              </li>
            ))}
          </ul>
        ) : totalStructuredCount === 0 ? (
          <p className="text-xs text-muted-foreground">
            {uiI18n.t("dialogueAndChanges.noDetailedChangesYet", { ns: "directorNext" })}
          </p>
        ) : null}

        {totalStructuredCount > 0 ? (
          <div className="pt-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded ? (
                <>
                  <ChevronUp className="mr-1 size-3.5" aria-hidden="true" />
                  {uiI18n.t("dialogueAndChanges.hideAllChangesButton", { ns: "directorNext" })}
                </>
              ) : (
                <>
                  <ChevronDown className="mr-1 size-3.5" aria-hidden="true" />
                  {uiI18n.t("dialogueAndChanges.viewAllChangesButton", { ns: "directorNext" })}
                </>
              )}
            </Button>
          </div>
        ) : null}

        {expanded ? (
          <div className="space-y-4 border-t border-border/50 pt-4 text-xs">
            {report.dialogueInfluences.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionDialogueInfluences", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-2">
                  {report.dialogueInfluences.map((item) => (
                    <li key={item.id} className="space-y-1 border-l-2 border-primary/35 pl-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {item.characterName} · {uiI18n.t("dialogueAndChanges.influenceWindowBadge", {
                            ns: "directorNext",
                            start: item.targetStartChapterOrder,
                            end: item.targetEndChapterOrder,
                          })}
                        </span>
                        <span className={item.appliedInThisChapter ? "font-medium text-primary" : "text-muted-foreground"}>
                          {item.appliedInThisChapter
                            ? uiI18n.t("dialogueAndChanges.appliedSuggestionBadge", { ns: "directorNext" })
                            : item.status === "expired"
                              ? uiI18n.t("dialogueAndChanges.influenceStatusExpired", { ns: "directorNext" })
                              : uiI18n.t("dialogueAndChanges.influenceStatusActive", { ns: "directorNext" })}
                        </span>
                      </div>
                      <p className="leading-5 text-muted-foreground">{item.summary}</p>
                      {item.sourceAuthorQuote ? (
                        <p className="text-[11px] leading-5 text-muted-foreground">
                          <span className="font-medium text-foreground/80">
                            {getLocale().startsWith("en") ? "Dialogue source: " : "来源对话："}
                          </span>
                          “{item.sourceAuthorQuote}”
                        </p>
                      ) : null}
                      {!item.appliedInThisChapter && item.unappliedReason ? (
                        <p className="text-[11px] leading-5 text-amber-700 dark:text-amber-300">
                          <span className="font-medium">
                            {getLocale().startsWith("en") ? "Not reflected yet: " : "本章尚未体现原因："}
                          </span>
                          {item.unappliedReason}
                        </p>
                      ) : null}
                      {item.evidenceQuotes.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <span className="italic text-muted-foreground">“{item.evidenceQuotes[0]}”</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs text-primary"
                            onClick={() => onLocateEvidence(item.evidenceQuotes)}
                          >
                            {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.characterChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionCharacters", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-1.5 text-muted-foreground">
                  {report.characterChanges.map((item) => (
                    <li key={item.characterId} className="flex flex-wrap items-baseline justify-between gap-2">
                      <span>
                        <strong className="font-medium text-foreground">{item.characterName}：</strong>
                        {item.summary}
                      </span>
                      {onTalkToCharacter ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          onClick={() => onTalkToCharacter(item.characterId)}
                        >
                          {uiI18n.t("dialogueAndChanges.chatWithCharacterAction", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.relationChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionRelations", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-1.5 text-muted-foreground">
                  {report.relationChanges.map((item, idx) => (
                    <li key={`${item.sourceCharacterName}-${item.targetCharacterName}-${idx}`}>
                      <strong className="font-medium text-foreground">
                        {item.sourceCharacterName} ↔ {item.targetCharacterName}：
                      </strong>
                      {item.summary}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.foreshadowChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionForeshadows", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-2 text-muted-foreground">
                  {report.foreshadowChanges.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="mr-1.5 font-medium text-primary">
                          [{item.kind === "paid_off"
                            ? uiI18n.t("dialogueAndChanges.foreshadowPaidOff", { ns: "directorNext" })
                            : item.kind === "setup"
                              ? uiI18n.t("dialogueAndChanges.foreshadowSetup", { ns: "directorNext" })
                              : uiI18n.t("dialogueAndChanges.foreshadowUpdated", { ns: "directorNext" })}]
                        </span>
                        <strong className="font-medium text-foreground">{item.title}：</strong>
                        {item.summary}
                      </div>
                      {item.evidenceQuotes.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs text-primary"
                          onClick={() => onLocateEvidence(item.evidenceQuotes)}
                        >
                          {uiI18n.t("dialogueAndChanges.locateProseButton", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {report.resourceChanges.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-semibold text-foreground">
                  {uiI18n.t("dialogueAndChanges.sectionResources", { ns: "directorNext" })}
                </h4>
                <ul className="space-y-1.5 text-muted-foreground">
                  {report.resourceChanges.map((item) => (
                    <li key={item.id}>
                      <strong className="font-medium text-foreground">{item.name}</strong>
                      {item.holderName ? `（${item.holderName}）` : ""}：{item.summary}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
