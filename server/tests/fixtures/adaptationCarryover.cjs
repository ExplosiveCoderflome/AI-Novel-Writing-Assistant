function buildAdaptationCarryover(overrides = {}) {
  return {
    schemaVersion: 1,
    mode: "adaptation",
    closenessMode: "same_genre_skeleton",
    bookAnalysisId: "analysis-1",
    documentId: "doc-1",
    documentVersionId: "version-1",
    documentVersionNumber: 1,
    documentTitle: "参考小说",
    usedSectionKeys: ["plot_structure", "style_technique", "market_highlights"],
    generatedAt: "2026-12-08T00:00:00.000Z",
    adopted: true,
    sourceTraits: ["只在拆书层保留的证据"],
    bookRealization: ["把异常落到粮票上", "让主角自己追查", "第三条落地要求"],
    openingChapters: [
      { chapterNumber: 3, direction: "换粮票兑现第一次胜利" },
      { chapterNumber: 1, direction: "在盘点时发现粮票异常" },
      { chapterNumber: 2, direction: "让主角承担试探的代价" },
    ],
    basis: [{ sectionKey: "plot_structure", fieldKeys: [], summary: "只在拆书层保留的证据" }],
    adaptationFocus: {
      hooks: ["开场抛出可追查的疑点"],
      conflictLoops: ["施压、反击、升级"],
      payoffRhythm: ["小回报带出更大的风险"],
      targetGenreCue: "市井悬疑",
      mainlineSkeleton: ["卷入疑案", "顺线揭开交易链"],
      conversionPlan: "把争夺权柄的冲突转成囤粮交易",
    },
    ...overrides,
  };
}

module.exports = { buildAdaptationCarryover };
