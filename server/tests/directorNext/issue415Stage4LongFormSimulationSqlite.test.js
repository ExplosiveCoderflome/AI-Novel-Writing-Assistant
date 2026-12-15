const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const Sqlite = require("better-sqlite3");
const { fullSchemaSql } = require("../production/persistence/sqliteFixture.cjs");

const database = join(mkdtempSync(join(tmpdir(), "issue-415-stage4-")), "isolated.sqlite");
const sqlite = new Sqlite(database);
sqlite.exec(fullSchemaSql());
sqlite.close();
process.env.DATABASE_URL = `file:${database}`;
process.env.AI_NOVEL_DATABASE_MODE = "sqlite";

const {
  DEFAULT_TIERS,
  runLongFormSimulation,
  formatSimulationMarkdown,
  loadProductionDeps,
} = require("../../scripts/acceptance/issue415LongFormSimulation.cjs");

const deps = loadProductionDeps();

test.after(async () => {
  await deps.prisma.$disconnect();
});

test("Stage 4: deterministic long-form simulation passes across 30/100/300/1000/2000 chapter tiers with full telemetry", async () => {
  const report = await runLongFormSimulation({
    tiers: DEFAULT_TIERS,
    deps,
  });

  assert.equal(report.allPassed, true);
  assert.deepEqual(
    report.tiers.map((item) => item.tierChapters),
    [30, 100, 300, 1000, 2000],
  );

  for (const tier of report.tiers) {
    assert.equal(tier.passed, true, `Tier ${tier.tierChapters} failed`);
    assert.equal(tier.persistedChapters, tier.tierChapters);
    assert.equal(tier.nonEmptyProseChapters, tier.tierChapters - 1);
    assert.equal(tier.missingChapterOrders, 0);
    assert.equal(tier.duplicateChapterOrders, 0);
    assert.equal(tier.duplicateWriteViolations, 0);
    assert.equal(tier.protectedOverwrites, 0);
    assert.equal(tier.crossVolumeTitleCollisions, 0);
    assert.equal(tier.payoffSyncErrors, 0);
    assert.ok(tier.realServiceWrites >= 6);
    assert.equal(tier.stagesPreserved, true);
    assert.equal(tier.constraintsRetained, true);
    assert.equal(tier.completionFirstContinued, true);
    assert.equal(tier.qualityFirstPausedAndHeld, true);
    assert.ok(tier.bookEditPromptChars > 0);
    assert.ok(tier.chapterContextChars > 0);
    assert.ok(tier.contextBudget.usedTokens > 0);
    assert.ok(tier.contextBudget.tightBudget && typeof tier.contextBudget.tightBudget.overBudgetTokens === "number");
    assert.ok(tier.peakRssMb > 0);
    assert.ok(tier.peakHeapUsedMb > 0);
  }

  // Explicitly separates deterministic simulation from unverified real-model, hard-cap compression & manual UI milestones
  assert.equal(report.verificationScope, "deterministic_simulation_gate");
  assert.equal(report.unverifiedSeparateMilestones.length, 3);
  const markdown = formatSimulationMarkdown(report);
  assert.match(markdown, /2000/);
  assert.match(markdown, /real_model_2000_chapter_sampling/);
  assert.match(markdown, /tight_budget_hard_cap_compression/);
  assert.match(markdown, /manual_ui_multi_font_size_acceptance/);
  console.log("\n" + markdown + "\n");
});
