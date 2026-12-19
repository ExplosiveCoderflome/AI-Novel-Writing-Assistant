import test from "node:test";
import assert from "node:assert/strict";
import { locateFocusedReviewEvidence, locateFocusedReviewIssues } from "./focusedReviewEvidence.ts";

const issue = (evidenceQuote) => ({
  severity: "medium",
  category: "pacing",
  evidence: "中段推进不足。",
  evidenceQuote,
  fixSuggestion: "补充行动结果。",
});

test("focused review evidence resolves an exact source range", () => {
  const content = "顾沉推开门，雨声压过了街道。\n\n林晚收起铜钥，低声道：‘我会回来的。’";
  const result = locateFocusedReviewEvidence(content, issue("林晚收起铜钥，低声道：‘我会回来的。’"));

  assert.equal(result.status, "located");
  assert.deepEqual(result.candidateParagraphIndices, [1]);
  assert.equal(content.slice(result.candidateRanges[0].from, result.candidateRanges[0].to), "林晚收起铜钥，低声道：‘我会回来的。’");
});

test("focused review evidence keeps repeated source sentences ambiguous", () => {
  const content = "顾沉说：我会回来的。\n\n雨停了。\n\n林晚说：我会回来的。";
  const result = locateFocusedReviewEvidence(content, issue("我会回来的。"));

  assert.equal(result.status, "ambiguous");
  assert.deepEqual(result.candidateParagraphIndices, [0, 2]);
  assert.equal(result.candidateRanges.length, 2);
});

test("focused review evidence never invents a location", () => {
  const content = "只有这一段正文。";
  const results = locateFocusedReviewIssues(content, [issue(), issue("不存在的原句")]);

  assert.equal(results[0].status, "unavailable");
  assert.equal(results[1].status, "missing");
  assert.deepEqual(results[1].candidateRanges, []);
});
