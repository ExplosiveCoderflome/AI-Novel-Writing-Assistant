const test=require("node:test");
const assert=require("node:assert/strict");
const task=require("../dist/services/task/taskCenter.shared.js");

test("real task step projections carry bilingual labels while statuses, keys and timestamps retain their contracts",()=>{
  const steps=task.buildSteps(task.BOOK_ANALYSIS_STEPS,"running","preparing_notes","created","updated");
  assert.equal(steps[0].label,"排队");
  assert.equal(steps[0].labelUiMessage?.key,"taskMetadata:step.book_analysis.queued");
  const {taskMetadataResources}=require("@ai-novel/shared/taskUi");
  for(const defs of [task.BOOK_ANALYSIS_STEPS,task.NOVEL_PIPELINE_STEPS,task.KNOWLEDGE_DOCUMENT_STEPS,task.IMAGE_TASK_STEPS,task.STYLE_EXTRACTION_TASK_STEPS,task.NOVEL_WORKFLOW_STAGE_STEPS]){
    for(const status of ["queued","running","waiting_approval","succeeded","failed","cancelled"]){
      const projected=task.buildSteps(defs,status,defs[1].key,"created","updated");
      for(const step of projected){
        const key=step.labelUiMessage?.key.split(":")[1];
        assert.equal(taskMetadataResources["zh-CN"][key],step.label);
        assert.equal(typeof taskMetadataResources.en[key],"string");
        assert.doesNotMatch(taskMetadataResources.en[key],/\p{Script=Han}/u);
        assert.equal(step.updatedAt,step.status==="idle"?null:"updated");
      }
    }
  }
  assert.equal(task.buildSteps([{key:"custom",label:"用户中文步骤"}],"queued",null,"c","u")[0].labelUiMessage,undefined);
});

test("all task kinds attach explicit recovery descriptions without changing the original recovery hints",()=>{
  const {buildTaskRecoveryHint,getTaskRecoveryHintUiMessage}=require("../dist/services/task/records/index.js");
  const {taskMetadataResources}=require("@ai-novel/shared/taskUi");
  for(const kind of ["book_analysis","novel_pipeline","knowledge_document","image_generation","agent_run","novel_workflow","style_extraction"]){
    for(const status of ["queued","running","waiting_approval","succeeded","failed","cancelled"]){
      const message=getTaskRecoveryHintUiMessage(kind,status),key=message.key.split(":")[1];
      assert.equal(typeof taskMetadataResources["zh-CN"][key],"string");
      assert.equal(typeof buildTaskRecoveryHint(kind,status),"string");
      assert.equal(typeof taskMetadataResources.en[key],"string");
      assert.doesNotMatch(taskMetadataResources.en[key],/\p{Script=Han}/u);
    }
  }
});

test("only recognized protocol stages get display metadata",()=>{
  const {getTaskRecordUiMessages}=require("@ai-novel/shared/taskUi");
  assert.equal(getTaskRecordUiMessages("knowledge_document","running","embedding").currentStage.key,"taskMetadata:step.knowledge_document.embedding");
  assert.equal(getTaskRecordUiMessages("knowledge_document","running","用户中文阶段").currentStage,undefined);
  assert.equal(getTaskRecordUiMessages("agent_run","running","用户中文工具步骤").currentStage,undefined);
});
