const test = require('node:test');
const assert = require('node:assert/strict');
const {withExecutionSignal, withoutExecutionSignal, assertExecutionActive, executionSignal} = require('../../../dist/platform/runtime/execution');
const {DirectorWorker} = require('../../../dist/modules/director/application/worker');
const {RunLeaseLostError} = require('../../../dist/modules/director/application/execution');
const {reconcileOrphanDirectorNextGenerationJobs, reconcileStaleEpochDirectorNextRuns} = require('../../../dist/app/director/orphanJobs');
const {NovelVolumeService} = require('../../../dist/services/novel/volume/NovelVolumeService');
const {prisma} = require('../../../dist/db/prisma');

test('#313 withoutExecutionSignal detaches background work from an aborted parent execution scope', async () => {
  const controller = new AbortController();
  let detachedTask;

  await withExecutionSignal(controller.signal, async () => {
    assert.equal(executionSignal(), controller.signal);
    detachedTask = withoutExecutionSignal(async () => {
      assert.equal(executionSignal(), undefined);
      await new Promise(resolve => setTimeout(resolve, 20));
      assertExecutionActive();
      return 'completed';
    });
    controller.abort(new RunLeaseLostError());
  });

  assert.equal(await detachedTask, 'completed');
});

test('#313 DirectorWorker swallows RunLeaseLostError raised during execution or failure handling', async () => {
  const runtime = {
    nextId: () => 'attempt-1',
    now: () => new Date(),
    workerId: () => 'worker',
    leaseExpiresAt: now => new Date(now.getTime() + 5000),
  };
  let failureEvents = 0;
  const worker = new DirectorWorker({
    runtime,
    executionScope: withExecutionSignal,
    runRepository: {
      listLeaseCandidates: async () => ['run-1'],
      acquireLease: async () => true,
      heartbeat: async () => true,
      releaseLease: async () => {},
      getContract: async () => ({issuePolicy: {}}),
      getControl: async () => ({status: 'running', version: 1}),
      transition: async () => {},
    },
    eventLog: {
      list: async () => [],
      append: async () => {
        failureEvents += 1;
        throw new RunLeaseLostError();
      },
    },
    recoveryPolicy: {maxAttempts: () => 1},
    executor: {
      runOnce: async () => {
        throw new Error('transient error before lease lost');
      },
    },
  });

  // Must resolve cleanly without leaking RunLeaseLostError as an unhandled rejection
  await assert.doesNotReject(() => worker.tick());
  assert.equal(failureEvents, 1);
});

test('#314 reconcileOrphanDirectorNextGenerationJobs cleans V2 orphans while leaving V1 jobs untouched', async () => {
  const rows = [
    {
      id: 'v2-cancel-requested',
      status: 'running',
      payload: JSON.stringify({directorNext: {runId: 'run-active'}}),
      cancelRequestedAt: new Date('2026-12-01T00:00:00Z'),
      error: null,
      executionOwner: 'old-owner',
      executionLeaseExpiresAt: new Date('2026-12-01T00:05:00Z'),
      heartbeatAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      id: 'v2-run-cancelled',
      status: 'running',
      payload: JSON.stringify({directorNext: {runId: 'run-cancelled'}}),
      cancelRequestedAt: null,
      error: null,
      executionOwner: 'old-owner',
      executionLeaseExpiresAt: new Date('2026-12-01T00:05:00Z'),
      heartbeatAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      id: 'v2-run-paused',
      status: 'running',
      payload: JSON.stringify({directorNext: {runId: 'run-paused'}}),
      cancelRequestedAt: null,
      error: null,
      pendingManualRecovery: true,
      executionOwner: 'old-owner',
      executionLeaseExpiresAt: new Date('2026-12-01T00:05:00Z'),
      heartbeatAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      id: 'v2-run-completed',
      status: 'running',
      payload: JSON.stringify({directorNext: {runId: 'run-completed'}}),
      cancelRequestedAt: null,
      error: null,
      executionOwner: 'old-owner',
      executionLeaseExpiresAt: new Date('2026-12-01T00:05:00Z'),
      heartbeatAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      id: 'v2-live-during-startup',
      status: 'running',
      payload: JSON.stringify({directorNext: {runId: 'run-active'}}),
      cancelRequestedAt: null,
      error: null,
      executionOwner: 'fresh-owner',
      executionLeaseExpiresAt: new Date('2026-12-02T00:05:00Z'),
      heartbeatAt: new Date('2026-12-02T00:00:00Z'),
    },
    {
      id: 'v2-run-active-startup',
      status: 'running',
      payload: JSON.stringify({directorNext: {runId: 'run-active'}}),
      cancelRequestedAt: null,
      error: null,
      executionOwner: 'dead-process',
      executionLeaseExpiresAt: new Date('2026-12-01T00:05:00Z'),
      heartbeatAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      id: 'v1-job',
      status: 'running',
      payload: JSON.stringify({workflowTaskId: 'v1-task'}),
      cancelRequestedAt: new Date('2026-12-01T00:00:00Z'),
      error: null,
      executionOwner: 'v1-owner',
      executionLeaseExpiresAt: new Date('2026-12-01T00:05:00Z'),
      heartbeatAt: new Date('2026-12-01T00:00:00Z'),
    },
  ];
  const updates = new Map();
  const db = {
    generationJob: {
      findMany: async () => rows,
      updateMany: async ({where, data}) => {
        updates.set(where.id, data);
        return {count: 1};
      },
    },
    directorNextRunControl: {
      findMany: async () => [
        {runId: 'run-active', status: 'running'},
        {runId: 'run-cancelled', status: 'cancelled'},
        {runId: 'run-paused', status: 'paused'},
        {runId: 'run-completed', status: 'completed'},
      ],
    },
  };

  const result = await reconcileOrphanDirectorNextGenerationJobs({
    isStartup: true,
    now: new Date('2026-12-02T00:00:00Z'),
    db,
    isJobActive: jobId => jobId === 'v2-live-during-startup',
  });

  assert.deepEqual(result, {cancelled: 2, failed: 1, leaseCleared: 2});
  assert.equal(updates.get('v2-cancel-requested').status, 'cancelled');
  assert.equal(updates.get('v2-cancel-requested').executionOwner, null);
  assert.equal(updates.get('v2-run-cancelled').status, 'cancelled');
  assert.equal(updates.get('v2-run-completed').status, 'failed');
  const pausedUpdate = updates.get('v2-run-paused');
  assert.equal(pausedUpdate.executionOwner, null);
  assert.equal(Object.hasOwn(pausedUpdate, 'status'), false);
  assert.equal(Object.hasOwn(pausedUpdate, 'pendingManualRecovery'), false);
  assert.equal(updates.get('v2-run-active-startup').executionOwner, null);
  assert.equal(updates.get('v2-run-active-startup').status, undefined);
  assert.equal(updates.has('v2-live-during-startup'), false, 'a job resumed during startup must keep its fresh lease');
  assert.equal(updates.has('v1-job'), false, 'V1 jobs must never be mutated by V2 orphan reconciler');
});

test('#315 hydrateCanonicalChapterFields and mirrorChapterIntoWorkspace preserve planned taskSheet/sceneCards when Chapter row is null', async t => {
  const originalFindMany = prisma.chapter.findMany;
  const originalConfirmFindMany = prisma.directorNextRun.findMany;
  const originalSyncFindMany = prisma.chapterArtifactSyncCheckpoint.findMany;
  const originalOutlineFindUnique = prisma.outlineBookBinding.findUnique;
  const originalArtifactFindMany = prisma.directorNextArtifact.findMany;
  prisma.chapter.findMany = async () => [{
    id: 'ch-1',
    order: 1,
    title: '第一章',
    expectation: null,
    targetWordCount: 3000,
    conflictLevel: null,
    revealLevel: null,
    mustAvoid: null,
    taskSheet: null,
    sceneCards: null,
  }];
  prisma.directorNextRun.findMany = async () => [];
  prisma.chapterArtifactSyncCheckpoint.findMany = async () => [];
  prisma.outlineBookBinding.findUnique = async () => null;
  prisma.directorNextArtifact.findMany = async () => [];
  t.after(() => {
    prisma.chapter.findMany = originalFindMany;
    prisma.directorNextRun.findMany = originalConfirmFindMany;
    prisma.chapterArtifactSyncCheckpoint.findMany = originalSyncFindMany;
    prisma.outlineBookBinding.findUnique = originalOutlineFindUnique;
    prisma.directorNextArtifact.findMany = originalArtifactFindMany;
  });

  const service = new NovelVolumeService();
  const document = {
    novelId: 'n-1',
    activeVersionId: 'v-1',
    source: 'volume',
    volumes: [{
      id: 'vol-1',
      novelId: 'n-1',
      sortOrder: 1,
      title: '第一卷',
      status: 'active',
      openPayoffs: [],
      chapters: [{
        id: 'plan-1',
        chapterId: 'ch-1',
        volumeId: 'vol-1',
        chapterOrder: 1,
        title: '第一章',
        summary: '开局危机',
        conflictLevelSource: 'ai',
        taskSheet: '已生成待确认的任务单',
        sceneCards: '{"scenes":[{"key":"s1"}]}',
      }],
    }],
  };

  const hydrated = await service.hydrateCanonicalChapterFields('n-1', document);
  assert.equal(hydrated.document.volumes[0].chapters[0].taskSheet, '已生成待确认的任务单');
  assert.equal(hydrated.document.volumes[0].chapters[0].sceneCards, '{"scenes":[{"key":"s1"}]}');

  let persistedDoc = null;
  service.ensureVolumeWorkspace = async () => document;
  service.persistWorkspaceDocument = async (_novelId, nextDoc) => {
    persistedDoc = nextDoc;
    return nextDoc;
  };
  await service.mirrorChapterIntoWorkspace('n-1', {
    id: 'ch-1',
    order: 1,
    title: '第一章',
    taskSheet: null,
    sceneCards: null,
  });
  assert.equal(persistedDoc.volumes[0].chapters[0].taskSheet, '已生成待确认的任务单');
  assert.equal(persistedDoc.volumes[0].chapters[0].sceneCards, '{"scenes":[{"key":"s1"}]}');
});

test('#325 reconcileStaleEpochDirectorNextRuns retires stale-epoch and V1-switched runs while keeping current-epoch runs active', async () => {
  const retiredUpdates = new Map();
  const db = {
    directorNextRunControl: {
      findMany: async () => [
        {
          runId: 'run-stale-epoch-0',
          novelId: 'n-switched',
          version: 2,
          run: {
            contractJson: JSON.stringify({runId: 'run-stale-epoch-0', novelId: 'n-switched'}),
          },
        },
        {
          runId: 'run-current-epoch-1',
          novelId: 'n-switched',
          version: 3,
          run: {
            contractJson: JSON.stringify({runId: 'run-current-epoch-1', novelId: 'n-switched', executionEpoch: 1}),
          },
        },
        {
          runId: 'run-switched-to-v1',
          novelId: 'n-v1',
          version: 1,
          run: {
            contractJson: JSON.stringify({runId: 'run-switched-to-v1', novelId: 'n-v1', executionEpoch: 2}),
          },
        },
      ],
      updateMany: async ({where, data}) => {
        retiredUpdates.set(where.runId, {where, data});
        return {count: 1};
      },
    },
    novel: {
      findMany: async () => [
        {id: 'n-switched', directorEpoch: 1, directorVersion: 'v2'},
        {id: 'n-v1', directorEpoch: 2, directorVersion: 'v1'},
      ],
    },
  };

  const result = await reconcileStaleEpochDirectorNextRuns({db});
  assert.deepEqual(result, {retired: 2});
  assert.equal(retiredUpdates.has('run-stale-epoch-0'), true);
  assert.equal(retiredUpdates.get('run-stale-epoch-0').data.status, 'failed');
  assert.equal(retiredUpdates.get('run-stale-epoch-0').data.version, 3);
  assert.equal(retiredUpdates.has('run-switched-to-v1'), true);
  assert.equal(retiredUpdates.has('run-current-epoch-1'), false, 'active run in current directorEpoch must remain untouched');
});
