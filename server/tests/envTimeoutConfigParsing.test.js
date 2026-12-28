const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../dist/services/bookAnalysis/shared/bookAnalysis.config.js");

function setEnv(t, key, value) {
  const previous = process.env[key];
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

for (const value of [undefined, "", "  ", "invalid"]) {
  test(`book analysis uses defaults for ${JSON.stringify(value)}`, (t) => {
    setEnv(t, "BOOK_ANALYSIS_NOTES_TIMEOUT_MS", value);
    setEnv(t, "BOOK_ANALYSIS_SECTION_TIMEOUT_MS", value);
    setEnv(t, "BOOK_ANALYSIS_NOTES_CONCURRENCY", value);
    assert.equal(config.getBookAnalysisNotesTimeoutMs(), 240_000);
    assert.equal(config.getBookAnalysisSectionTimeoutMs(), 300_000);
    assert.equal(config.getBookAnalysisNotesConcurrency(), 2);
  });
}

test("book analysis still clamps explicit zero and floors valid numbers", (t) => {
  setEnv(t, "BOOK_ANALYSIS_NOTES_TIMEOUT_MS", "0");
  setEnv(t, "BOOK_ANALYSIS_SECTION_TIMEOUT_MS", " 12345.6 ");
  setEnv(t, "BOOK_ANALYSIS_NOTES_CONCURRENCY", "100");
  assert.equal(config.getBookAnalysisNotesTimeoutMs(), 5_000);
  assert.equal(config.getBookAnalysisSectionTimeoutMs(), 12_345);
  assert.equal(config.getBookAnalysisNotesConcurrency(), 8);
});
