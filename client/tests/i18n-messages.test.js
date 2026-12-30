import test from 'node:test';
import assert from 'node:assert/strict';

test('display descriptors keep a string fallback when interpolation options request a detailed translator result', async t => {
  const {setLocale,localizeMessage}=await import('../src/i18n/index.ts');
  t.after(()=>setLocale('zh-CN'));
  await setLocale('en');
  assert.equal(localizeMessage({key:'errors:serverError',params:{returnDetails:true}},'安全原始说明'),'安全原始说明');
});

test('structured system messages translate only valid known descriptors', async t => {
  const {setLocale} = await import('../src/i18n/index.ts');
  const {localizeMessage} = await import('../src/i18n/messages.ts');
  t.after(() => setLocale('zh-CN'));
  await setLocale('en');
  assert.equal(localizeMessage({key:'errors:bodyTooLarge'}, '原始说明'), 'The request is too large. Shorten the text or upload it in sections.');
  assert.equal(localizeMessage({key:'missing:newKey'}, '保留原始说明'), '保留原始说明');
  assert.equal(localizeMessage({key:'errors:upstreamConnection',params:{}}, '连接失败原文'), '连接失败原文');
  assert.equal(localizeMessage({key:'errors:upstreamConnection',params:{target:{secret:'private'}}}, '详细失败原文'), '详细失败原文');
  assert.equal(localizeMessage({key:'errors:upstreamConnection',params:{target:'provider.example:443',code:'ECONNREFUSED'}}, '原始说明'), 'Unable to connect to provider.example:443 (ECONNREFUSED). Check the provider connection or choose another model provider.');
});

test('validation paths and numeric constraints use UI labels without exposing input data', async t => {
  const {setLocale} = await import('../src/i18n/index.ts');
  const {localizeMessage} = await import('../src/i18n/messages.ts');
  t.after(() => setLocale('zh-CN'));
  await setLocale('en');
  assert.equal(localizeMessage({key:'validation:minString',params:{minimum:4},fieldPath:['storyInput',0]}, '原始校验说明'), 'Story idea / Item 1: Enter at least 4 characters.');
  assert.equal(localizeMessage({key:'validation:required',fieldPath:['newField']}, '原始校验说明'), 'newField: This field is required.');
});

test('API error presentation classifies generic errors independently of the translated title', async t => {
  const {setLocale} = await import('../src/i18n/index.ts');
  const {presentApiError} = await import('../src/i18n/messages.ts');
  t.after(() => setLocale('zh-CN'));
  const body={success:false,error:'服务器错误，请稍后重试。',code:'INTERNAL_SERVER_ERROR',uiMessage:{key:'errors:serverError'}};
  await setLocale('en');
  const english=presentApiError(500,body,'Axios request failed');
  assert.equal(english.title,'Server error. Try again later.');
  assert.equal(english.isGenericServerError,true);
  await setLocale('zh-CN');
  const chinese=presentApiError(500,body,'Axios request failed');
  assert.equal(chinese.isGenericServerError,true);
  assert.notEqual(chinese.title,english.title);
  assert.equal(presentApiError(500,{error:'服务器错误，请稍后重试。'},'fallback').isGenericServerError,true);
});

test('API presentation localizes validation details and preserves unknown provider diagnostics', async t => {
  const {setLocale} = await import('../src/i18n/index.ts');
  const {presentApiError} = await import('../src/i18n/messages.ts');
  t.after(() => setLocale('zh-CN'));
  await setLocale('en');
  const validation=presentApiError(400,{error:'请求参数校验失败。',message:'故事想法输入：不能为空。',uiMessage:{key:'errors:validationFailed'},uiDetails:[{key:'validation:required',fieldPath:['storyInput'],fallback:'故事想法输入：不能为空。'}]},'fallback');
  assert.equal(validation.title,'Check the request fields.');
  assert.equal(validation.description,'Story idea: This field is required.');
  const diagnostic='模型连接失败：provider-specific diagnostic XYZ';
  assert.equal(presentApiError(503,{error:diagnostic,code:'new_provider_code'},'fallback').title,diagnostic);
  assert.equal(presentApiError(undefined,undefined,'Network Error').title,'Unable to connect. Check your network and try again.');
  assert.equal(presentApiError(400,{error:'重复提示',message:'重复提示'},'fallback').description,undefined);
});

test('stream presentation translates system frames while preserving AI content and machine state', async t => {
  const {setLocale} = await import('../src/i18n/index.ts');
  const {localizeStreamFrame} = await import('../src/i18n/messages.ts');
  t.after(() => setLocale('zh-CN'));
  await setLocale('en');
  for (const frame of [{type:'chunk',content:'原有中文正文'}, {type:'reasoning',content:'原有推理内容'}, {type:'done',fullContent:'完整中文作品'}]) {
    assert.equal(localizeStreamFrame(frame),frame);
  }
  const frame={type:'run_status',runId:'run',status:'failed',phase:'finalizing',message:'原有失败说明',uiMessage:{key:'errors:serverError'}};
  const localized=localizeStreamFrame(frame);
  assert.equal(localized.message,'Server error. Try again later.');
  assert.equal(localized.runId,'run');
  assert.equal(localized.status,'failed');
  assert.equal(localized.phase,'finalizing');
  assert.equal(frame.message,'原有失败说明');
  assert.equal(localizeStreamFrame({type:'error',error:'服务器错误，请稍后重试。'}).error,'Server error. Try again later.');
});

test('a cached local UI error resolves the current language without rewriting its descriptor', async t => {
  const {setLocale,createUiMessageError} = await import('../src/i18n/index.ts');
  t.after(() => setLocale('zh-CN'));
  const descriptor=Object.freeze({key:'errors:serverError'});
  const error=createUiMessageError(descriptor);
  assert.ok(error instanceof Error);
  await setLocale('en');
  assert.equal(error.message,'Server error. Try again later.');
  await setLocale('zh-CN');
  assert.equal(error.message,'服务器错误，请稍后重试。');
  assert.equal(descriptor.key,'errors:serverError');
});

test('cached API error descriptors are presented in the current language while unknown diagnostics stay intact',async t=>{
 const {setLocale,presentErrorMessage}=await import('../src/i18n/index.ts');
 t.after(()=>setLocale('zh-CN'));
 const error=Object.assign(new Error('original transport message'),{response:{status:500,data:{error:'旧中文系统错误',uiMessage:{key:'errors:serverError'}}}});
 const raw=new Error('模型原始中文诊断');
 await setLocale('en');assert.equal(presentErrorMessage(error),'Server error. Try again later.');assert.equal(presentErrorMessage(raw),raw.message);
 await setLocale('zh-CN');assert.equal(presentErrorMessage(error),'服务器错误，请稍后重试。');assert.equal(error.message,'original transport message');
});

test('chapter edit guards keep their original errors and present each recovery action in the active language', async t => {
  const {replaceChapterSelection, insertChapterContinuation, applySelectedChapterEditorDiff} =
    await import('../../shared/types/chapterEditor/document.ts');
  const {setLocale, presentErrorMessage} = await import('../src/i18n/index.ts');
  t.after(() => setLocale('zh-CN'));
  const cases = [
    [() => replaceChapterSelection('甲乙', {from: 1, to: 2, text: '丙'}, '丁'), 'selectionChanged', 'Select it again'],
    [() => insertChapterContinuation('甲乙', 3, '丁'), 'cursorChanged', 'Place your cursor'],
    [() => applySelectedChapterEditorDiff('甲', '乙', [], new Set()), 'incompleteDiff', 'comparison is incomplete'],
    [() => applySelectedChapterEditorDiff('甲', '甲', [{id: 'a', type: 'equal', text: '甲'}], new Set(['stale'])), 'changesUnavailable', 'Select the edits'],
  ];
  for (const [action, key, recovery] of cases) {
    let error;
    assert.throws(action, thrown => {error = thrown; return thrown instanceof Error;});
    assert.deepEqual(error.uiMessage, {key: 'validation:chapterEditor.' + key});
    const original = error.message;
    await setLocale('en');
    assert.ok(presentErrorMessage(error).includes(recovery));
    assert.equal(presentErrorMessage(new Error(original)), original);
    await setLocale('zh-CN');
    assert.equal(presentErrorMessage(error), original);
  }
});

test('both locales distinguish exclusive and inclusive numeric limits', async t => {
  const {localizeMessage, setLocale} = await import('../src/i18n/index.ts');
  t.after(() => setLocale('zh-CN'));
  const bounds = [
    ['greaterThan', {minimum: 0}, 'The value must be greater than 0.', '必须大于 0。'],
    ['minNumber', {minimum: 0}, 'The value must be at least 0.', '不能小于 0。'],
    ['lessThan', {maximum: 2.5}, 'The value must be less than 2.5.', '必须小于 2.5。'],
    ['maxNumber', {maximum: 2.5}, 'The value must be no greater than 2.5.', '不能大于 2.5。'],
  ];
  for (const locale of ['en', 'zh-CN']) {
    await setLocale(locale);
    for (const [key, params, english, chinese] of bounds) {
      assert.equal(localizeMessage({key: 'validation:' + key, params}), locale === 'en' ? english : chinese);
    }
  }
});

test('malformed JSON errors localize in both languages via descriptor, code, and legacy text (#749)', async t => {
  const {setLocale} = await import('../src/i18n/index.ts');
  const {localizeMessage, presentApiError} = await import('../src/i18n/messages.ts');
  t.after(() => setLocale('zh-CN'));

  await setLocale('en');
  assert.equal(localizeMessage({key: 'errors:invalidJson'}, '请求体不是合法的 JSON。'), 'The request body is not valid JSON.');
  assert.equal(presentApiError(400, {code: 'INVALID_JSON', error: '请求体不是合法的 JSON。', uiMessage: {key: 'errors:invalidJson'}}).title, 'The request body is not valid JSON.');
  assert.equal(presentApiError(400, {code: 'INVALID_JSON'}).title, 'The request body is not valid JSON.');

  await setLocale('zh-CN');
  assert.equal(localizeMessage({key: 'errors:invalidJson'}, 'fallback'), '请求体不是合法的 JSON。');
  assert.equal(presentApiError(400, {code: 'INVALID_JSON', uiMessage: {key: 'errors:invalidJson'}}).title, '请求体不是合法的 JSON。');
});
