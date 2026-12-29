const fs = require('node:fs');
const path = require('node:path');

// Narrow journal fixtures do not need the legacy director's unrelated foreign keys.
module.exports = function applyObservabilityMigration(db) {
  db.exec('CREATE TABLE IF NOT EXISTS "DirectorLlmUsageRecord" ("id" TEXT PRIMARY KEY, "durationMs" INTEGER)');
  db.exec(fs.readFileSync(path.join(__dirname, '../../src/prisma/migrations.sqlite/20261106090000_llm_observability/migration.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(__dirname, '../../src/prisma/migrations.sqlite/20261116135000_invocation_output_budget/migration.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(__dirname, '../../src/prisma/migrations.sqlite/20261223231500_llm_usage_market_scan_run_id/migration.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(__dirname, '../../src/prisma/migrations.sqlite/20261224133000_llm_usage_book_analysis_and_outline_id/migration.sql'), 'utf8'));
};
