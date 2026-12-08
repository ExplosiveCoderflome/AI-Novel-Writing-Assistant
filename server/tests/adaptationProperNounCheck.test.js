const test = require("node:test");
const assert = require("node:assert/strict");
const { ADAPTATION_SOURCE_PROPER_NOUN_LEAK: code } = require("@ai-novel/shared/types/creativeCarryoverContract");
const { addAdaptationProperNounAssessment, checkAdaptationProperNouns, hasOnlyAdaptationProperNounIssue } = require("../dist/services/novel/director/reference/AdaptationProperNounCheck.js");
const { projectAcceptance } = require("../dist/modules/production/infrastructure/stages/acceptanceProjection.js");
const { buildRepairReviewChecklist } = require("../dist/prompting/prompts/novel/acceptance/repairVerification.js");
const { chapterAcceptanceAssessmentSchema, chapterAcceptanceModelSchema } = require("../dist/prompting/prompts/novel/chapterAcceptance.prompts.js");
const { hashProductionContent } = require("../dist/modules/production/application/index.js");
const { next, progress, profile, call } = require("./production/domain/fixtures.cjs");

const accepted = { status: "accepted", continuePolicy: "continue", repairability: "none",
  blockingIssues: [], repairDirectives: [], missingObligations: [], riskTags: [] };
const names = ["寒鸦岛", "折潮剑"];
const review = (content) => addAdaptationProperNounAssessment(accepted, { content, sourceNames: names, ownedNames: [] });

test("a distinct source name produces a local patch and the model is not asked to judge the same list", () => {
  const content = "他在寒鸦岛的码头等到天亮。";
  const assessment = review(content);
  assert.equal(assessment.status, "repairable");
  assert.equal(assessment.repairability, "none");
  assert.deepEqual(assessment.riskTags, [code]);
  assert.match(assessment.blockingIssues[0].fixSuggestion, /寒鸦岛.*保留事件/);
  assert.equal(assessment.blockingIssues[0].currentEvidence, content);
  assert.equal(assessment.repairDirectives[0].mode, "patch");
  assert.equal(assessment.repairDirectives[0].issueCode, code);
  assert.equal(chapterAcceptanceAssessmentSchema.shape.repairDirectives.parse(assessment.repairDirectives)[0].issueCode, code);
  assert.equal(chapterAcceptanceModelSchema.shape.repairDirectives.parse(assessment.repairDirectives)[0].issueCode, undefined);
  const verdict = projectAcceptance({ content, stage: "accept", assessment });
  assert.deepEqual(verdict.issues, [{ code, severity: "medium", patchable: true, nonBlocking: true }]);
  assert.equal(verdict.replan, "none");
  const unit = progress({ original: { contentHash: verdict.contentHash, verdict } });
  assert.deepEqual(next(unit), { kind: "run_stage", stage: "repair" });
  const checklist = buildRepairReviewChecklist({ content, repairReviewBaseline: assessment });
  assert.deepEqual(checklist.issues, []);
  assert.deepEqual(checklist.repairDirectives, []);
});

test("patch classification survives revised wording and old assessments with matching issue instructions", () => {
  const content = "他在寒鸦岛的码头等到天亮。";
  const assessment = review(content);
  const [directive] = assessment.repairDirectives;
  const revised = { ...assessment, repairDirectives: [{ ...directive, instruction: "Replace the source name." }] };
  const legacy = { ...assessment, repairDirectives: [{ ...directive, issueCode: undefined }] };
  for (const baseline of [revised, legacy]) {
    assert.equal(hasOnlyAdaptationProperNounIssue(baseline), true);
    assert.equal(projectAcceptance({ content, stage: "accept", assessment: baseline }).issues[0].nonBlocking, true);
    assert.deepEqual(buildRepairReviewChecklist({ content, repairReviewBaseline: baseline }).repairDirectives, []);
  }
  const unrelated = { mode: "patch", target: "character", instruction: "局部替换原作专名：改掉另一处角色叫法。" };
  const mixed = { ...revised, repairDirectives: [...revised.repairDirectives, unrelated] };
  assert.equal(hasOnlyAdaptationProperNounIssue(mixed), false);
  assert.deepEqual(buildRepairReviewChecklist({ content, repairReviewBaseline: mixed }).repairDirectives, [unrelated]);
  assert.equal(hasOnlyAdaptationProperNounIssue({ ...assessment, repairDirectives: [] }), false);
});

test("unresolved or detect-only name findings become chapter debt without a quality pause", () => {
  const originalContent = "他在寒鸦岛拔出了折潮剑。";
  const candidateContent = "回到寒鸦岛之后，他终于拔出折潮剑。";
  const original = projectAcceptance({ content: originalContent, stage: "accept", assessment: review(originalContent) });
  const assessment = review(candidateContent);
  assessment.repairVerification = {
    contentHash: hashProductionContent(candidateContent), checks: [],
    factPreservation: { sourceContentHash: original.contentHash, status: "preserved", correctionIssueIds: [] },
  };
  const candidate = projectAcceptance({ content: candidateContent, stage: "verify", assessment, originalContentHash: original.contentHash });
  assert.deepEqual(candidate.issues, [{ code, severity: "high", patchable: true, nonBlocking: true }]);
  assert.equal(candidate.replan, "none");
  assert.equal(call("selectCandidate", original, candidate).selected, "original");
  const unit = progress({ original: { contentHash: original.contentHash, verdict: original } });
  const detectOnly = profile({ repair: { maxAttempts: 0, mode: "detect_only" } });
  assert.equal(next(unit, detectOnly).kind, "select_final");
  const selected = { ...unit, selected: "original", selectedContentHash: original.contentHash, repairAttemptsUsed: 1 };
  assert.equal(next(selected).kind, "record_debt");
  assert.equal(next(selected).debts[0].code, code);
  const committed = { ...selected, completed: [...selected.completed, "commit"], debtRecorded: true, committedContentHash: original.contentHash };
  assert.deepEqual(next(committed, profile(), { blockingAction: "pause_for_manual" }), { kind: "run_stage", stage: "reconcile" });
});

test("guard skips old snapshots and protects the book's own names, aliases and embedded names", () => {
  assert.equal(review("旧港的人已经登船。"), accepted);
  assert.equal(addAdaptationProperNounAssessment(accepted, { content: "寒鸦岛", ownedNames: [] }), accepted);
  const input = { content: "他的别名是陆北，常往寒鸦岛镇看海。Annabelle 朝 Ann 和 A.B. 招手。",
    sourceNames: ["陆北", "寒鸦岛", "Ann", "A.B.", "剑"], ownedNames: ["陆北", "寒鸦岛镇"] };
  assert.deepEqual(checkAdaptationProperNouns(input).map(item => item.term), ["Ann", "A.B."]);
  assert.deepEqual(checkAdaptationProperNouns({ ...input, content: "Annabelle 在寒鸦岛镇看海。" }), []);
  assert.deepEqual(checkAdaptationProperNouns({ ...input, content: "从寒鸦岛镇出发，他去了寒鸦岛。" }).map(item => item.term), ["寒鸦岛"]);
});
