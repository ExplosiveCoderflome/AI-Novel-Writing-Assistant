import type {
  ChangeImpactFactualConflict,
  ChangeImpactMotivationCandidate,
  ThreeLayerChapterChangeImpactReport,
} from "@ai-novel/shared/types/novel/storyReadScope";

export interface FilteredChapterChangeImpact {
  invalidationOrders: number[];
  invalidationMinOrder: number | null;
  invalidationMaxOrder: number | null;
  invalidationArtifactKinds: string[];
  factualConflicts: ChangeImpactFactualConflict[];
  motivationReviews: ChangeImpactMotivationCandidate[];
}

/**
 * Filters a three-layer chapter change impact report so UI reminders ONLY display:
 * - Layer 1 deterministic invalidation range,
 * - Layer 2 factual conflicts strictly anchored to a non-empty `sourceQuote` and valid offset,
 * - Layer 3 character motivation candidates marked `needs_review` with `authorDecisionRequired: true`.
 */
export function filterEvidenceAnchoredImpact(
  report: ThreeLayerChapterChangeImpactReport,
): FilteredChapterChangeImpact {
  const invalidationOrders = Array.from(
    new Set(report.layer1Invalidation.map((item) => item.chapterOrder).filter((n) => Number.isFinite(n))),
  ).sort((a, b) => a - b);
  const invalidationArtifactKinds = Array.from(
    new Set(report.layer1Invalidation.map((item) => item.artifactKind)),
  );
  const factualConflicts = report.layer2FactualConflicts.filter(
    (item) => (
      typeof item.sourceQuote === "string"
      && item.sourceQuote.trim().length > 0
      && typeof item.startOffset === "number"
      && typeof item.endOffset === "number"
      && item.startOffset >= 0
      && item.endOffset > item.startOffset
    ),
  );
  const motivationReviews = report.layer3MotivationReview.filter(
    (item) => item.status === "needs_review" && item.authorDecisionRequired === true,
  );
  return {
    invalidationOrders,
    invalidationMinOrder: invalidationOrders[0] ?? null,
    invalidationMaxOrder: invalidationOrders[invalidationOrders.length - 1] ?? null,
    invalidationArtifactKinds,
    factualConflicts,
    motivationReviews,
  };
}

export function shouldDisplayImpactReminder(
  report: ThreeLayerChapterChangeImpactReport | null | undefined,
): report is ThreeLayerChapterChangeImpactReport {
  if (!report || report.scannedDownstreamChapterCount <= 0) {
    return false;
  }
  const filtered = filterEvidenceAnchoredImpact(report);
  return (
    filtered.invalidationOrders.length > 0
    || filtered.factualConflicts.length > 0
    || filtered.motivationReviews.length > 0
  );
}

export function buildHistoricalImpactBookEditPrompt(
  report: ThreeLayerChapterChangeImpactReport,
  chapterTitle: string,
  locale: "zh-CN" | "en" = "zh-CN",
): string {
  const filtered = filterEvidenceAnchoredImpact(report);
  if (locale === "en") {
    const lines = [
      `I just manually revised Chapter ${report.sourceChapterOrder} ("${chapterTitle}"). Please help check downstream continuity without silently overwriting existing chapters.`,
    ];
    if (filtered.factualConflicts.length > 0) {
      lines.push("Evidence-anchored factual conflicts to review:");
      for (const item of filtered.factualConflicts.slice(0, 5)) {
        lines.push(`- Chapter ${item.chapterOrder} ("${item.chapterTitle}"), term "${item.matchedTerm}", quote: "${item.sourceQuote}"`);
      }
    }
    if (filtered.motivationReviews.length > 0) {
      lines.push("Chapters needing character motivation review:");
      for (const item of filtered.motivationReviews.slice(0, 5)) {
        lines.push(`- Chapter ${item.chapterOrder} ("${item.chapterTitle}"): ${item.relatedCharacters.join(", ")}`);
      }
    }
    return lines.join("\n");
  }
  const lines = [
    `我刚手动修改了第 ${report.sourceChapterOrder} 章《${chapterTitle}》，请帮我排查后续章节是否需要联动调整（请先给出修改建议，不要直接静默改写后文）。`,
  ];
  if (filtered.factualConflicts.length > 0) {
    lines.push("需核对的带原文证据事实冲突：");
    for (const item of filtered.factualConflicts.slice(0, 5)) {
      lines.push(`- 第 ${item.chapterOrder} 章《${item.chapterTitle}》（线索“${item.matchedTerm}”）：原句“${item.sourceQuote}”`);
    }
  }
  if (filtered.motivationReviews.length > 0) {
    lines.push("需复核人物动机的章节：");
    for (const item of filtered.motivationReviews.slice(0, 5)) {
      lines.push(`- 第 ${item.chapterOrder} 章《${item.chapterTitle}》（涉及角色：${item.relatedCharacters.join("、")}）`);
    }
  }
  return lines.join("\n");
}

export function buildHistoricalImpactBranchingPrefill(
  report: ThreeLayerChapterChangeImpactReport,
  chapterTitle: string,
  locale: "zh-CN" | "en" = "zh-CN",
): { forkAfterChapterOrder: number; authorQuestion: string } {
  const filtered = filterEvidenceAnchoredImpact(report);
  const terms = Array.from(new Set(filtered.factualConflicts.map((item) => item.matchedTerm))).slice(0, 3);
  if (locale === "en") {
    const focus = terms.length > 0 ? ` focusing on ${terms.join(", ")}` : "";
    return {
      forkAfterChapterOrder: report.sourceChapterOrder,
      authorQuestion: `After revising Chapter ${report.sourceChapterOrder} ("${chapterTitle}")${focus}, compare possible downstream plot routes while preserving character motivations.`,
    };
  }
  const focus = terms.length > 0 ? `（重点围绕：${terms.join("、")}）` : "";
  return {
    forkAfterChapterOrder: report.sourceChapterOrder,
    authorQuestion: `基于我刚修订的第 ${report.sourceChapterOrder} 章《${chapterTitle}》${focus}，推演后续剧情的几种可行走向及对人物动机的影响。`,
  };
}
