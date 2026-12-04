export const manuscriptOriginal = "前言原文\r\n第一章原文甲\r\n\r\n第一章原文乙\r\n书尾原文";
const copy = value => JSON.parse(JSON.stringify(value));
export const manuscriptState = {calls: [], failImport: false, failConfirm: false, conflictApply: false};

export function resetManuscriptFixture() {
  Object.assign(manuscriptState, {calls: [], failImport: false, failConfirm: false, conflictApply: false});
  manuscriptState.session = {
    id: "session-stable", projectId: "project-stable", sourceId: "source-stable", version: 1,
    source: {sourceHash: "source-hash", originalFileName: "用户中文原稿.txt", encoding: "utf-8", charCount: manuscriptOriginal.length},
    units: [{draftId: "front-stable", role: "front_matter", title: "用户中文前言", needsReview: false, range: {start: 0, end: 6}}, {draftId: "body-stable", role: "body", title: "用户中文章节", needsReview: false, range: {start: 6, end: manuscriptOriginal.length}}],
    coverage: {complete: true, unresolvedCount: 0, bodyUnitCount: 1, attachmentUnitCount: 1, coverageHash: "coverage-hash"},
  };
  const unit = {id: "unit-stable", title: "用户中文章节", chapterId: "chapter-stable", status: "active", displayOrder: 1, workingRevision: 3, contentHash: "unit-hash", content: "用户中文工作稿\n第二行原文", originalText: "用户中文原稿\r\n第二行原文", sourceRanges: [{start: 0, end: 8}]};
  manuscriptState.workspace = {
    project: {id: "project-stable", title: "用户中文书名", structureVersion: 7, baselineOutlineProjectId: "original-outline", baselineOutlineRevisionId: "baseline-revision", workingOutlineProjectId: "working-outline", workingOutlineRevisionId: "working-revision", baselineSourceType: "inferred_from_manuscript"},
    source: {version: 1, sourceHash: "source-hash", charCount: manuscriptOriginal.length}, currentUnit: unit,
    units: [unit, {...unit, id: "unit-next", title: "用户中文下一章", displayOrder: 2}, {...unit, id: "unit-inactive", title: "用户中文停用章", displayOrder: 3, status: "inactive"}],
    proposals: [], syncState: "succeeded",
  };
  manuscriptState.baseline = {...copy(manuscriptState.workspace), project: {...copy(manuscriptState.workspace.project), baselineOutlineProjectId: null, baselineOutlineRevisionId: null}};
  manuscriptState.outlines = [{id: "author-outline", title: "作者中文大纲"}];
  manuscriptState.revisions = [{id: "author-revision", version: 2}, {id: "corrected-revision", version: 3}];
  manuscriptState.baselineProposal = {
    id: "baseline-proposal", kind: "outline_baseline", status: "pending", candidateRevisionId: "author-revision", outlineProjectId: "author-outline", coverageHash: "baseline-coverage-hash",
    document: {story: {title: "模型中文故事标题", synopsis: "模型中文故事梗概", endingDirection: "模型中文结局"}, chapters: [{nodeId: "node-stable", title: "模型中文章节名", summary: "模型中文章节摘要"}]}, warnings: [], evidence: [],
  };
  manuscriptState.candidateProposal = {
    id: "revision-proposal", unitId: unit.id, kind: "revision", status: "pending", candidates: [{id: "candidate-stable", label: "模型中文候选名", content: "模型中文候选正文\n保留原有换行", summary: "模型中文修订摘要", rationale: "模型中文修订理由", riskNotes: ["模型中文风险"], diffChunks: [{id: "diff-stable", type: "insert", text: "模型中文候选正文"}]}],
  };
  manuscriptState.structureProposal = {id: "structure-proposal", status: "pending", impact: {before: ["unit-stable", "unit-next"], after: ["unit-stable", "unit-next"], invalidateFrom: 2, affectedUnitIds: ["unit-next"], references: ["模型中文关联说明"], warnings: ["模型中文影响提示"]}};
}

const record = (name, args) => {manuscriptState.calls.push([name, ...args]);};
export const manuscriptApiFixture = {
  async createManuscriptImport(...args) {record("import", args); if (manuscriptState.failImport) {manuscriptState.failImport = false; throw new Error("原始中文导入错误");} return {sessionId: "session-stable"};},
  async getManuscriptSession(...args) {record("session", args); return copy(manuscriptState.session);},
  async splitManuscript(...args) {record("split", args); return copy(manuscriptState.session);},
  async getManuscriptSourceText(...args) {record("source", args); return manuscriptOriginal.slice(args[2], args[3]);},
  async saveManuscriptPartition(...args) {record("partition", args); manuscriptState.session = {...manuscriptState.session, version: 2, units: copy(args[1].units)}; return copy(manuscriptState.session);},
  async confirmManuscriptImport(...args) {record("confirm-import", args); if (manuscriptState.failConfirm) {manuscriptState.failConfirm = false; throw new Error("原始中文确认错误");} return {novelId: "novel-created"};},
  async getManuscriptWorkspace(...args) {record("workspace", args); return copy(manuscriptState.workspace);},
  async getManuscriptProposal(...args) {record("proposal", args); return copy(manuscriptState.candidateProposal);},
  async saveManuscriptUnit(...args) {record("save", args); const unit = {...manuscriptState.workspace.currentUnit, content: args[2].content, workingRevision: 4, contentHash: "saved-unit-hash"}; manuscriptState.workspace = {...manuscriptState.workspace, currentUnit: unit, units: manuscriptState.workspace.units.map(item => item.id === unit.id ? unit : item)}; return {};},
  async previewManuscriptRevision(...args) {record("preview", args); return copy(manuscriptState.candidateProposal);},
  async applyManuscriptProposal(...args) {record("apply", args); if (manuscriptState.conflictApply) {manuscriptState.conflictApply = false; const error = new Error("原始中文版本冲突"); error.status = 409; throw error;} return {};},
  async previewManuscriptBaseline(...args) {record("baseline", args); return copy(manuscriptState.baselineProposal);},
  async confirmManuscriptBaseline(...args) {record("confirm-baseline", args); return {};},
  async previewManuscriptStructure(...args) {record("structure", args); return copy(manuscriptState.structureProposal);},
  async diagnoseManuscriptUnit(...args) {record("diagnose", args); return copy(manuscriptState.candidateProposal);},
  async restoreManuscriptOriginal(...args) {record("restore", args); return copy(manuscriptState.candidateProposal);},
  async undoManuscriptChange(...args) {record("undo", args); return {};},
  async rejectManuscriptProposal(...args) {record("reject", args); return {};},
  async cancelManuscriptTask(...args) {record("cancel", args); return {};},
  async retryManuscriptTask(...args) {record("retry", args); return copy(manuscriptState.candidateProposal);},
  async retryManuscriptSync(...args) {record("sync", args); return {};},
};

export const manuscriptOutlineFixture = {
  async listOutlines(...args) {record("outlines", args); return copy(manuscriptState.outlines);},
  async listOutlineRevisions(...args) {record("outline-revisions", args); return copy(manuscriptState.revisions);},
  async getOutlineRevision(...args) {record("outline-revision", args); return {version: 2, document: copy(manuscriptState.baselineProposal.document)};},
};
