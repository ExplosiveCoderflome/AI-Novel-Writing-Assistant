import { useCallback, useEffect, useState } from "react";
import type { ThreeLayerChapterChangeImpactReport } from "@ai-novel/shared/types/novel/storyReadScope";
import { analyzeNovelChapterChangeImpact } from "@/api/novel";
import { shouldDisplayImpactReminder } from "@/lib/chapterChangeImpact/changeImpactHandoff";

export interface HistoricalImpactState {
  report: ThreeLayerChapterChangeImpactReport;
  chapterTitle: string;
}

export function useHistoricalChapterImpact(options: {
  novelId: string;
  enabled?: boolean;
}) {
  const { novelId, enabled = true } = options;
  const [impactState, setImpactState] = useState<HistoricalImpactState | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  useEffect(() => {
    setImpactState(null);
    setIsAnalyzing(false);
  }, [novelId]);

  const analyzeSavedChapter = useCallback(async (input: {
    chapterId: string;
    chapterOrder: number;
    chapterTitle: string;
    beforeContent: string;
    afterContent: string;
    hasDownstreamChapters?: boolean;
  }) => {
    if (!enabled || !novelId) return;
    if (input.hasDownstreamChapters === false) return;
    if (input.beforeContent.replace(/\r\n/g, "\n").trim() === input.afterContent.replace(/\r\n/g, "\n").trim()) {
      return;
    }

    setIsAnalyzing(true);
    try {
      const response = await analyzeNovelChapterChangeImpact(novelId, input.chapterId, {
        previousContent: input.beforeContent,
        nextContent: input.afterContent,
        changeKind: "edit",
      });
      const report = response.data?.report;
      if (response.data?.triggered && shouldDisplayImpactReminder(report)) {
        setImpactState({ report, chapterTitle: input.chapterTitle });
      }
    } catch {
      // Never block or fail chapter saving if advisory impact analysis is unavailable.
    } finally {
      setIsAnalyzing(false);
    }
  }, [enabled, novelId]);

  const dismissImpact = useCallback(() => {
    setImpactState(null);
  }, []);

  return {
    impactState,
    isAnalyzing,
    analyzeSavedChapter,
    dismissImpact,
  };
}
