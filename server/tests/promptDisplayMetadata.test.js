const test=require("node:test");
const assert=require("node:assert/strict");
const {PromptWorkbenchService}=require("../dist/prompting/PromptWorkbenchService.js");
const {listRegisteredPromptAssets}=require("../dist/prompting/registry.js");
const {getOfficialPromptSlotLibrary}=require("../dist/prompting/slots/officialSlotLibrary.js");
const {getSlotDefaultHash}=require("../dist/prompting/slots/slotResolution.js");
const {promptMetadataResources}=require("@ai-novel/shared/promptUi");

const read=(locale,descriptor)=>{
  assert.ok(descriptor?.key,"producer must supply an explicit display descriptor");
  const [namespace,key]=descriptor.key.split(":");assert.equal(namespace,"promptMetadata");
  return promptMetadataResources[locale][key];
};

test("all registered catalog and slot labels have bilingual DTO metadata without changing registered assets",()=>{
  const assets=listRegisteredPromptAssets();
  const before=assets.map(asset=>JSON.stringify(asset.slots));
  const items=new PromptWorkbenchService({}).listCatalog();
  assert.equal(items.length,assets.length);
  for(const item of items){
    assert.equal(read("zh-CN",item.shortDescriptionUiMessage),item.shortDescription);
    assert.equal(read("zh-CN",item.descriptionUiMessage),item.description);
    assert.doesNotMatch(read("en",item.shortDescriptionUiMessage),/\p{Script=Han}/u);
    for(const slot of item.slots){
      assert.ok(slot.labelUiMessage, `Missing slot label for ${item.id}/${slot.key}`);
      assert.equal(read("zh-CN",slot.labelUiMessage),slot.label);
      assert.equal(read("zh-CN",slot.descriptionUiMessage),slot.description);
      assert.doesNotMatch(read("en",slot.labelUiMessage),/\p{Script=Han}/u);
      assert.doesNotMatch(read("en",slot.descriptionUiMessage),/\p{Script=Han}/u);
      const original=assets.find(asset=>asset.id===item.id&&asset.version===item.version).slots.find(def=>def.key===slot.key);
      assert.equal(getSlotDefaultHash(slot),getSlotDefaultHash(original));
      assert.deepEqual(slot.default,original.default);
      if(slot.options)for(const option of slot.options){assert.equal(read("zh-CN",option.labelUiMessage),option.label);assert.equal(option.copy,original.options.find(value=>value.value===option.value).copy);}
    }
  }
  assert.deepEqual(assets.map(asset=>JSON.stringify(asset.slots)),before);
});

test("catalog keyword search includes English display descriptions without a locale parameter",()=>{
  const items=new PromptWorkbenchService({}).listCatalog({keyword:"Chapter writing"});
  assert.ok(items.some(item=>item.id==="novel.chapter.writer"));
  assert.ok(new PromptWorkbenchService({}).listCatalog({keyword:"Natural prose rules"}).some(item=>item.id==="novel.chapter.writer"));
  assert.ok(new PromptWorkbenchService({}).listCatalog({keyword:"How to tell the directions apart"}).some(item=>item.id==="novel.director.direction_pair"));
});

test("official slot DTOs retain hashes and execution defaults while exposing display labels",()=>{
  const library=getOfficialPromptSlotLibrary("novel.chapter.writer");
  assert.equal(read("en",library.officialProfiles[0].labelUiMessage),"Current official version");
  assert.equal(read("en",library.slots.find(slot=>slot.key==="writer.pov").labelUiMessage),"Point of view");
  assert.ok(library.slots.every(slot=>typeof slot.defaultHash==="string"));
});

test("real live session creation adds a title descriptor while retaining the original observability label and prompt",()=>{
  const {beginLlmLiveSession}=require("../dist/platform/llm/live/llmLiveSession.js");
  const {llmLiveBroker}=require("../dist/platform/llm/live/LlmLiveBroker.js");
  const session=beginLlmLiveSession({label:"原始备用标签",mode:"text",promptMeta:{promptId:"novel.chapter.writer",promptVersion:"v1",taskType:"writer",semanticRetryAttempts:1000},promptText:"用户中文实际提示词"});
  const [snapshot]=llmLiveBroker.getSnapshots({interactionId:session.interactionId});
  assert.equal(snapshot.context.label,"章节正文生成 · novel.chapter.writer@v1 · 校验重试 1000");
  assert.equal(snapshot.context.promptText,"用户中文实际提示词");
  assert.match(read("en",snapshot.context.labelUiMessage),/Chapter writing/);
  assert.equal(snapshot.context.labelUiMessage.params.attempts,1000);
  session.complete();
});
