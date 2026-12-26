import test from "node:test";
import assert from "node:assert/strict";

test("live replay retains raw content, clears stale descriptors and localizes only at display time", async () => {
  const {updateLlmLiveSession} = await import("../src/lib/llmLive/sessionState.ts");
  const {setLocale,localizeMessage} = await import("../src/i18n/index.ts");
  const at="2026-12-01T00:00:00.000Z";
  const context={interactionId:"session-stable",label:"原始调用名",mode:"text",promptText:"用户中文提示词"};
  let session=updateLlmLiveSession(undefined,{type:"session_started",seq:1,at,context});
  assert.equal(session.phase,"requesting");
  await setLocale("en");
  assert.equal(localizeMessage(session.phaseUiMessage,session.phaseMessage),"Connecting to the model");
  session=updateLlmLiveSession(session,{type:"reasoning_delta",seq:2,at,interactionId:context.interactionId,content:"模型原始中文推理",totalReasoningChars:8});
  assert.equal(localizeMessage(session.phaseUiMessage,session.phaseMessage),"The model is thinking");
  session=updateLlmLiveSession(session,{type:"output_delta",seq:3,at,interactionId:context.interactionId,content:"用户中文正文",totalChars:6});
  session=updateLlmLiveSession(session,{type:"phase_changed",seq:4,at,interactionId:context.interactionId,phase:"validating",message:"正在检查生成结果",uiMessage:{key:"liveExecution:presentation.systemChecking"}});
  assert.equal(localizeMessage(session.phaseUiMessage,session.phaseMessage),"Checking the generated result");
  assert.equal(session.preview,"用户中文正文");
  assert.equal(session.reasoning,"模型原始中文推理");
  assert.equal(session.context,context);
  const before=JSON.stringify(session);
  await setLocale("zh-CN");
  assert.equal(localizeMessage(session.phaseUiMessage,session.phaseMessage),"正在检查生成结果");
  assert.equal(JSON.stringify(session),before);
  session=updateLlmLiveSession(session,{type:"phase_changed",seq:5,at,interactionId:context.interactionId,phase:"applying",message:"旧服务端原始自定义说明"});
  assert.equal(session.phaseUiMessage,undefined);
  await setLocale("en");
  assert.equal(localizeMessage(session.phaseUiMessage,session.phaseMessage),"旧服务端原始自定义说明");
  session=updateLlmLiveSession(session,{type:"session_failed",seq:6,at,interactionId:context.interactionId,message:"未知上游诊断",uiMessage:{key:"unknown:phase"}});
  assert.equal(localizeMessage(session.phaseUiMessage,session.phaseMessage),"未知上游诊断");
  assert.equal(session.phase,"failed");
  await setLocale("zh-CN");
});

test("every declared live system descriptor has a complete bundled message in both UI languages", async () => {
  const {LLM_LIVE_SYSTEM_MESSAGES}=await import("@ai-novel/shared/types/llmLive");
  const {setLocale,localizeMessage}=await import("../src/i18n/index.ts");
  try {
    for(const locale of ["zh-CN","en"]){
      await setLocale(locale);
      for(const descriptor of Object.values(LLM_LIVE_SYSTEM_MESSAGES)){
        const text=localizeMessage(descriptor,"原始对照");
        assert.notEqual(text,"原始对照",descriptor.key);
        assert.ok(text.trim(),descriptor.key);
        if(locale==="en")assert.doesNotMatch(text,/\p{Script=Han}/u);
      }
    }
  } finally {await setLocale("zh-CN");}
});

test("unknown live events are ignored while session_failed still fails the session", async () => {
  const {updateLlmLiveSession} = await import("../src/lib/llmLive/sessionState.ts");
  const at="2026-12-01T00:00:00.000Z";
  const context={interactionId:"s-unknown",label:"x",mode:"text",promptText:"p"};
  let session=updateLlmLiveSession(undefined,{type:"session_started",seq:1,at,context});
  session=updateLlmLiveSession(session,{type:"output_delta",seq:2,at,interactionId:context.interactionId,content:"abc",totalChars:3});
  const before=JSON.stringify(session);
  const same=updateLlmLiveSession(session,{type:"context_updated",seq:3,at:"2026-12-02T00:00:00.000Z",interactionId:context.interactionId});
  assert.equal(same,session);
  assert.equal(JSON.stringify(session),before);
  session=updateLlmLiveSession(session,{type:"output_delta",seq:4,at,interactionId:context.interactionId,content:"def",totalChars:6});
  assert.equal(session.preview,"abcdef");
  assert.equal(session.phase,"streaming");
  assert.equal(session.seq,4);
  session=updateLlmLiveSession(session,{type:"session_failed",seq:5,at,interactionId:context.interactionId,message:"boom"});
  assert.equal(session.phase,"failed");
  assert.equal(session.phaseMessage,"boom");
  assert.equal(session.completedAt,at);
});
