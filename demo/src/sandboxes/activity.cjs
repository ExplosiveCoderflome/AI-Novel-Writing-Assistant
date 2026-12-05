"use strict";

const { DatabaseSync } = require("node:sqlite");

// These statuses represent runnable work. A saved manual pause does not need a resident process.
const active = [
  ...["GenerationJob", "NovelWorkflowTask", "StyleExtractionTask", "ImageGenerationTask", "BookAnalysis"]
    .map(table => [table, "pendingManualRecovery = 0 AND status IN ('queued','running')"]),
  ["DirectorNextRunControl", "status IN ('queued','running')"],
  ["DirectorRunCommand", "status IN ('queued','leased','running')"],
  ["DirectorRuntimeCommand", "status IN ('queued','leased','running')"],
  ["DirectorRuntimeExecution", "status IN ('leased','running')"],
  ["AgentRun", "status IN ('queued','running')"],
  ["RagIndexJob", "status IN ('queued','running')"],
  ["NovelSideEffectJob", "status IN ('pending','queued','processing','running')"],
  ["ManuscriptRevisionProposal", "status = 'generating'"],
  ["ShortStoryRevisionJob", "status IN ('queued','running')"],
  ["ComicBatchJob", "status IN ('pending','queued','running')"],
  ["ComicExportJob", "status IN ('pending','queued','running')"],
  ["DramaBatchJob", "status IN ('pending','queued','running')"],
  ["MarketScanRun", "status IN ('queued','running','analyzing')"],
  ["ChapterArtifactSyncCheckpoint", "artifactType = 'timeline_finalization' AND status = 'running'"],
  ["OutlineFeedbackRun", "status IN ('pending','running')"],
];

const activeQuery = "SELECT " + active.map(([table, condition]) =>
  'EXISTS (SELECT 1 FROM "' + table + '" WHERE ' + condition + ")").join(" OR ") + " AS busy";

function hasDurableWork(databasePath) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return db.prepare(activeQuery).get().busy === 1;
  } finally {
    db.close();
  }
}

module.exports = { hasDurableWork };
