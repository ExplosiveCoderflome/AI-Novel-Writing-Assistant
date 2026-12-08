const test=require('node:test');const assert=require('node:assert/strict');
const {resumeBusiness,cancelBusiness}=require('../../../dist/app/director/savedContent');
const {parsePipelinePayload}=require('../../../dist/services/novel/pipelineJobState');
const {readReplanRoute}=require('../../../dist/app/director/productionKernel/recovery/replan');
const decision={issueCode:'quality.replan_required',action:'pause_for_manual',reason:'章节路线需要调整',locked:true,policySource:'task_snapshot',retryExhaustedAction:'pause_for_manual',chapterOrder:1};
const legacyBinding=async({where})=>{assert.deepEqual(where,{runId:'run',type:'production_batch_implementation'});return [];};
test('explicit replan recovery requires a changed route for the affected chapter and retains issue history', async () => {
  const contract = { runId: 'run', novelId: 'book', chapterRange: { from: 1, to: 2 } };
  const unit = { novelId: 'book', chapterId: 'chapter', order: 1 };
  const job = {
    id: 'job', novelId: 'book', status: 'queued', startOrder: 1, endOrder: 2, pendingManualRecovery: true,
    payload: JSON.stringify({ directorNext: { runId: 'run', decisions: [decision] }, replanAlertDetails: ['明确需要重规划'] }),
  };
  const plan = { id: 'plan', volumeId: 'volume', chapterId: unit.chapterId, chapterOrder: 1, title: '受影响章节', summary: '原路线' };
  const savedDocument = () => JSON.stringify({ volumes: [{ id: 'volume', sortOrder: 1, title: '卷一', chapters: [plan] }] });
  const version = { id: 'version', novelId: 'book', updatedAt: new Date('2026-10-03T00:00:00Z'), contentJson: savedDocument() };
  let baseline, locked, updated;
  const tx = {
    directorNextRunControl: { findUniqueOrThrow: async ({ where }) => {
      assert.deepEqual(where, { runId: 'run' });
      return { status: 'paused' };
    } },
    directorNextEvent: {
      findMany: legacyBinding,
      findFirst: async ({ where }) => where.type === 'chapter_batch_job'
        ? { payloadJson: JSON.stringify({ jobId: job.id }) }
        : { type: 'stop_signal', payloadJson: JSON.stringify({ kind: 'replan', chapterRoute: baseline }) },
    },
    generationJob: { findUniqueOrThrow: async () => job, updateMany: async input => {
      updated = input;
      return { count: 1 };
    } },
    chapter: { findFirst: async () => ({ id: unit.chapterId }) },
    volumePlanVersion: { findFirst: async () => version, updateMany: async input => {
      locked = input;
      return { count: 1 };
    } },
  };
  baseline = { jobId: job.id, chapterId: unit.chapterId, fingerprint: (await readReplanRoute(tx, unit)).fingerprint };
  version.updatedAt = new Date('2026-10-03T01:00:00Z');
  await assert.rejects(() => resumeBusiness(contract, tx), error => error.statusCode === 400);
  assert.equal(updated, undefined);
  assert.equal(locked, undefined);

  plan.summary = '本章调整后的路线';
  version.contentJson = savedDocument();
  await resumeBusiness(contract, tx);
  assert.equal(locked.where.contentJson, version.contentJson);
  assert.deepEqual(updated.where, { id: job.id, pendingManualRecovery: true, payload: job.payload });
  const payload = parsePipelinePayload(updated.data.payload);
  assert.equal(payload.directorNext.resolvedDecisionCount, 1);
  assert.deepEqual(payload.directorNext.decisions, [decision]);
  assert.deepEqual(payload.replanAlertDetails ?? [], []);
  assert.equal(updated.data.pendingManualRecovery, false);
});
test('cancelling a run requests only owned jobs and leaves foreign jobs and prose untouched',async()=>{
 const updates=[];const tx={directorNextEvent:{findMany:legacyBinding},generationJob:{findMany:async()=>[
  {id:'owned',status:'running',payload:JSON.stringify({directorNext:{runId:'run',decisions:[]}})},
  {id:'foreign',status:'queued',payload:'{}'},
  {id:'pending',status:'queued',payload:JSON.stringify({directorNext:{runId:'run',decisions:[]}})}],update:async input=>updates.push(input)}};
 await cancelBusiness({runId:'run',novelId:'book'},tx);
 assert.deepEqual(updates.map(row=>row.where.id),['owned','pending']);assert.ok(updates[0].data.cancelRequestedAt instanceof Date);assert.equal(updates[0].data.status,undefined);assert.equal(updates[1].data.status,'cancelled');
});
