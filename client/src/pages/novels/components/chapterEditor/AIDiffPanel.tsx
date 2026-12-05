import { i18n as uiI18n, useTranslation as useUiTranslation, presentUiFeedback } from "@/i18n";
import type { ChapterEditorCandidate } from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";
import { CHAPTER_EDITOR_CURSOR_OPERATION_LABELS, CHAPTER_EDITOR_OPERATION_LABELS } from "./document";
import type { ChapterEditorSessionState } from "./chapterEditorTypes";

interface AIDiffPanelProps {
  session: ChapterEditorSessionState;
  activeCandidate: ChapterEditorCandidate | null;
  isApplying: boolean;
  onSelectCandidate: (candidateId: string) => void;
  onChangeViewMode: (mode: "inline" | "block") => void;
  onAccept: () => void;
  onReject: () => void;
  onRegenerate: () => void;
}

function requestLabel(session: ChapterEditorSessionState) {
  if (session.mode === "continuation" && session.continuationOperation) {
    return uiI18n.t("presentation.generatingOperation", { ns: "chapterEditor", operation: CHAPTER_EDITOR_CURSOR_OPERATION_LABELS[session.continuationOperation] });
  }
  if (session.requestSource === "freeform") {
    return uiI18n.t(session.scope === "chapter" ? "presentation.generatingARevisionForTheFullChapter" : "presentation.revisingThePassageWithYourInstructions", { ns: "chapterEditor" });
  }
  if (session.presetOperation) {
    return uiI18n.t("presentation.generatingOperation", { ns: "chapterEditor", operation: CHAPTER_EDITOR_OPERATION_LABELS[session.presetOperation] });
  }
  return uiI18n.t(session.requestSource ? "presentation.generatingARevision" : "presentation.reviewPendingRevision", { ns: "chapterEditor" });
}

export default function AIDiffPanel(props: AIDiffPanelProps) {
  useUiTranslation("chapterEditor");
  const {
    session,
    activeCandidate,
    isApplying,
    onSelectCandidate,
    onChangeViewMode,
    onAccept,
    onReject,
    onRegenerate,
  } = props;

  const errorText = session.errorMessage && presentUiFeedback(session.errorMessage);
  const isIdle = session.status === "idle";
  const statusText = isIdle
    ? uiI18n.t("presentation.selectManuscriptTextToStartALocalAiRevision", {ns: "chapterEditor"})
    : session.status === "loading"
      ? uiI18n.t("presentation.generatingCandidates", {ns: "chapterEditor"})
      : session.status === "error"
        ? errorText || uiI18n.t("presentation.generationFailed", {ns: "chapterEditor"})
        : requestLabel(session);

  return (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden rounded-3xl border border-border/70 bg-background shadow-sm xl:min-h-0">
      <div className="shrink-0 space-y-3 border-b border-border/70 px-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-foreground">{uiI18n.t("aiRewriteResult", {ns: "chapterEditor"})}</div>
            <div className="text-xs text-muted-foreground">{statusText}</div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={session.viewMode === "block" ? "default" : "outline"}
              onClick={() => onChangeViewMode("block")}
              disabled={isIdle}
            >{uiI18n.t("paragraphComparison", {ns: "chapterEditor"})}</Button>
            <Button
              size="sm"
              variant={session.viewMode === "inline" ? "default" : "outline"}
              onClick={() => onChangeViewMode("inline")}
              disabled={isIdle}
            >{uiI18n.t("detailMarkers", {ns: "chapterEditor"})}</Button>
          </div>
        </div>

        {session.status === "ready" ? (
          <div className="flex flex-wrap gap-2">
            {(session.candidates ?? []).map((candidate) => (
              <Button
                key={candidate.id}
                size="sm"
                variant={candidate.id === session.activeCandidateId ? "default" : "outline"}
                onClick={() => onSelectCandidate(candidate.id)}
              >
                {candidate.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {isIdle ? (
          <>
            <div className="rounded-2xl border border-dashed border-border/70 bg-muted/10 p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("resultPanelPinnedHint", {ns: "chapterEditor"})}</div>
            <div className="rounded-2xl border border-border/70 bg-muted/10 p-4">
              <div className="text-sm font-medium text-foreground">{uiI18n.t("awaitingRewrite", {ns: "chapterEditor"})}</div>
              <div className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("rewriteCandidatesHint", {ns: "chapterEditor"})}</div>
            </div>
          </>
        ) : null}

        {session.status === "loading" ? (
          <div className="rounded-2xl border border-dashed border-border/70 bg-muted/10 p-4 text-sm text-muted-foreground">{uiI18n.t("generatingCandidates", {ns: "chapterEditor"})}</div>
        ) : null}

        {session.status === "error" ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
            {errorText || uiI18n.t("candidateGenerationFailed", {ns: "chapterEditor"})}
          </div>
        ) : null}

        {session.status === "ready" && activeCandidate ? (
          <>
            <div className="space-y-2 rounded-2xl border border-border/70 bg-muted/10 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-sm font-medium text-foreground">{activeCandidate.label}</div>
                {activeCandidate.semanticTags && activeCandidate.semanticTags.length > 0 ? (
                  <div className="flex flex-wrap justify-end gap-2">
                    {activeCandidate.semanticTags.map((tag) => (
                      <span key={tag} className="rounded-full bg-muted px-2 py-1 text-[11px] text-muted-foreground">
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              {activeCandidate.summary ? (
                <div className="text-sm leading-6 text-muted-foreground">{activeCandidate.summary}</div>
              ) : null}
            </div>

            {session.viewMode === "block" ? (
              <div className="rounded-2xl border border-border/70 bg-muted/10 p-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("paragraphPatchDiffHint", {ns: "chapterEditor"})}</div>
            ) : (
              <div className="rounded-2xl border border-border/70 bg-muted/10 p-3 text-sm leading-6 text-muted-foreground">{uiI18n.t("detailMarkerDiffHint", {ns: "chapterEditor"})}</div>
            )}
          </>
        ) : null}
      </div>

      <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 border-t border-border/70 px-4 py-4">
        <Button size="sm" variant="outline" onClick={onReject} disabled={isIdle || session.status === "loading" || isApplying}>{uiI18n.t("rejectAll", {ns: "chapterEditor"})}</Button>
        <Button size="sm" variant="outline" onClick={onRegenerate} disabled={isIdle || session.status === "loading" || isApplying}>{uiI18n.t("regenerate", {ns: "chapterEditor"})}</Button>
        <Button size="sm" onClick={onAccept} disabled={session.status !== "ready" || !activeCandidate || isApplying}>
          {isApplying ? uiI18n.t("applying", {ns: "chapterEditor"}) : uiI18n.t("acceptAll", {ns: "chapterEditor"})}
        </Button>
      </div>
    </div>
  );
}
