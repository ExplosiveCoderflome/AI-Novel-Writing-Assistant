const test=require('node:test'),assert=require('node:assert/strict');
const {buildDirectorDisplayState}=require('../dist/services/novel/director/projections/DirectorDisplayStateBuilder.js');
const {buildDirectorDashboardView}=require('../dist/services/novel/director/projections/DirectorDashboardViewBuilder.js');

test('director display producers attach identities to fixed stages, checkpoints, actions and status without changing original text',()=>{
 const task={status:'waiting_approval',currentStage:'structured_outline',currentItemKey:'beat_sheet',checkpointType:'chapter_batch_ready',progress:0.5};
 const display=buildDirectorDisplayState({task,projection:null,factStep:null});
 assert.equal(display.uiMessages?.stageLabel?.key,'directorMetadata:stage.structured_outline');
 assert.equal(display.uiMessages?.checkpointLabel?.key,'directorMetadata:checkpoint.chapter_batch_ready.waitingApprovalLabel');
 assert.equal(display.steps.find(step=>step.key==='structured_outline').labelUiMessage?.key,'directorMetadata:stage.structured_outline');
 const dashboard=buildDirectorDashboardView({task,projection:null,displayState:display});
 assert.equal(dashboard.uiMessages?.statusLabel?.key,'directorMetadata:dashboard.status.waiting_user');
 assert.equal(dashboard.primaryAction.type,'confirm_and_continue');
 assert.equal(dashboard.primaryAction.labelUiMessage?.key,'directorMetadata:action.confirm_and_continue');
 assert.equal(dashboard.primaryAction.label,'确认并继续');
 assert.equal(dashboard.progressPercent,50);
 assert.equal(dashboard.requiresUserAction,true);
});

test('director displays keep authored action text and errors opaque and describe only selected system fallbacks',()=>{
 const task={status:'running',currentStage:'structured_outline',currentItemKey:'beat_sheet',currentItemLabel:'用户中文章节',progress:0.3};
 const display=buildDirectorDisplayState({task,projection:null,factStep:null});
 assert.equal(display.currentAction,'用户中文章节');
 assert.equal(display.uiMessages?.currentAction,undefined);
 const dashboard=buildDirectorDashboardView({task,projection:null,displayState:display});
 assert.equal(dashboard.currentAction,'用户中文章节');
 assert.equal(dashboard.uiMessages?.currentAction,undefined);
 const pausedTask={status:'queued',pendingManualRecovery:true,lastError:'用户中文恢复原因'};
 const pausedDisplay=buildDirectorDisplayState({task:pausedTask,projection:null,factStep:null});
 const paused=buildDirectorDashboardView({task:pausedTask,projection:null,displayState:pausedDisplay});
 assert.equal(paused.currentAction,'用户中文恢复原因');
 assert.equal(paused.uiMessages?.currentAction,undefined);
 const emptyDisplay=buildDirectorDisplayState({task:{status:'idle'},projection:null,factStep:null});
 assert.equal(emptyDisplay.uiMessages?.currentAction?.key,'directorMetadata:currentAction.syncing');
});

test('all checkpoint label variants retain their original result and expose a complete bilingual identity',()=>{
 const {getWorkflowCheckpointLabel,WORKFLOW_CHECKPOINT_CATALOG}=require('@ai-novel/shared/types/directorWorkflowStepCatalog');
 const {directorMetadataResources}=require('@ai-novel/shared/directorUi');
 for(const entry of WORKFLOW_CHECKPOINT_CATALOG)for(const status of [null,'queued','running','waiting_approval','failed','succeeded','cancelled'])for(const preferPausedLabel of [false,true]){
  const input={checkpointType:' '+entry.checkpoint+' ',status,preferPausedLabel,fallback:'用户中文回退'},before=JSON.stringify(input),presentation={};
  const raw=getWorkflowCheckpointLabel(input),described=getWorkflowCheckpointLabel(input,presentation);
  assert.equal(described,raw);
  const key=presentation.labelUiMessage?.key.replace(/^directorMetadata:/,'');
  assert.equal(directorMetadataResources['zh-CN'][key],raw);
  assert.equal(typeof directorMetadataResources.en[key],'string');
  assert.doesNotMatch(directorMetadataResources.en[key],/\p{Script=Han}/u);
  assert.equal(JSON.stringify(input),before);
 }
 const custom={};assert.equal(getWorkflowCheckpointLabel({checkpointType:'custom',fallback:'用户中文检查点'},custom),'用户中文检查点');assert.equal(custom.labelUiMessage,undefined);
 const empty={};assert.equal(getWorkflowCheckpointLabel({checkpointType:'custom'},empty),'暂无');assert.equal(empty.labelUiMessage.key,'directorMetadata:checkpoint.none');
});
