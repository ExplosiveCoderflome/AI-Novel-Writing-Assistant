const test=require("node:test");
const assert=require("node:assert/strict");
const {PromptWorkbenchService}=require("../dist/prompting/PromptWorkbenchService.js");
const {promptMetadataResources,getPromptContextReferencePresentation}=require("@ai-novel/shared/promptUi");
const {listRegisteredPromptAssets}=require("../dist/prompting/registry.js");

function service(){
  const service=new PromptWorkbenchService({});
  service.preparePreviewExecutionContext=async input=>({executionContext:input.executionContext,notes:[]});
  service.contextBroker.resolve=async()=>({blocks:[],selectedBlockIds:[],droppedBlockIds:[],summarizedBlockIds:[],missingRequiredGroups:[],resolverErrors:[]});
  return service;
}

test("real reference producers attach display metadata without changing executable tokens",async()=>{
  const api=service();
  const catalog=await api.contextReferences({promptId:"novel.chapter.writer"});
  const input=catalog.items.find(item=>item.token==="{{input.chapterTitle}}");
  assert.equal(input.label,"章节标题");
  assert.equal(promptMetadataResources.en[input.labelUiMessage?.key.split(":")[1]],"Chapter title");
  const slot=catalog.items.find(item=>item.token==="{{slot.writer.tonePreference}}");
  assert.equal(promptMetadataResources.en[slot.labelUiMessage?.key.split(":")[1]],"Tone and pacing");
  const context=catalog.items.find(item=>item.token==="{{context.book_contract}}");
  assert.equal(promptMetadataResources.en[context.labelUiMessage?.key.split(":")[1]],"Book contract");
  // This explicit writer requirement has no hint; display metadata must preserve that absence.
  assert.equal(context.description,undefined);
  assert.equal(context.descriptionUiMessage,undefined);
  const short=await api.contextReferences({promptId:"novel.short_story.segment.write"});
  assert.equal(promptMetadataResources.en[short.items.find(item=>item.key==="segment").labelUiMessage?.key.split(":")[1]],"Current segment task");
  assert.ok(short.items.every(item=>item.token.startsWith("{{")&&item.token.endsWith("}}")));
});

test("reference hints cover registered requirements without decorating execution requirements",()=>{
  const assets=listRegisteredPromptAssets();
  const before=assets.map(asset=>JSON.stringify({requirements:asset.contextRequirements,policy:asset.contextPolicy,slots:asset.slots}));
  const catalog=new PromptWorkbenchService({}).listCatalog();
  let checked=0;
  for(const item of catalog){
    const asset=assets.find(asset=>asset.id===item.id&&asset.version===item.version);
    for(const requirement of item.contextRequirements){
      const ui=getPromptContextReferencePresentation({promptId:item.id,group:requirement.group,required:requirement.required,usesPolicyDefaults:!asset.contextRequirements?.length});
      if(!requirement.sourceHint){assert.equal(ui.descriptionUiMessage,undefined);continue;}
      assert.ok(ui.descriptionUiMessage,`${item.id}:${requirement.group}`);
      const hint=promptMetadataResources.en[ui.descriptionUiMessage.key.split(":")[1]];
      assert.equal(typeof hint,"string");
      assert.doesNotMatch(hint,/\p{Script=Han}/u);
      if(asset.contextRequirements?.length)assert.equal(hint,requirement.sourceHint);
      assert.equal(requirement.labelUiMessage,undefined);
      assert.equal(requirement.descriptionUiMessage,undefined);
      checked++;
    }
  }
  assert.ok(checked>200);
  assert.deepEqual(assets.map(asset=>JSON.stringify({requirements:asset.contextRequirements,policy:asset.contextPolicy,slots:asset.slots})),before);
  assert.deepEqual(getPromptContextReferencePresentation({promptId:"custom.user",group:"custom_group"}),{});
});
