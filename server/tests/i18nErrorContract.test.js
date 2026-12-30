const test = require('node:test');
const assert = require('node:assert/strict');
const {z} = require('zod');
const {errorHandler,AppError} = require('../dist/middleware/errorHandler');

function handle(error) {
  let body,status;
  const original=console.error;
  console.error=()=>{};
  try {errorHandler(error,{method:'POST',originalUrl:'/fixture'},{locals:{},setHeader(){},status(value){status=value;return {json(value){body=value;}};}},()=>{});}
  finally {console.error=original;}
  return {body,status};
}

test('generic and request-size errors expose optional UI descriptors without private diagnostics',()=>{
  const internal=handle(Error('SQL private-token=secret'));
  assert.equal(internal.status,500);
  assert.equal(internal.body.code,'INTERNAL_SERVER_ERROR');
  assert.deepEqual(internal.body.uiMessage,{key:'errors:serverError'});
  assert.doesNotMatch(JSON.stringify(internal.body),/SQL|private-token|secret/);
  const large=handle({type:'entity.too.large'});
  assert.equal(large.status,413);
  assert.deepEqual(large.body.uiMessage,{key:'errors:bodyTooLarge'});
});

test('Zod validation sends field paths and bounds while keeping the legacy readable message',()=>{
  const result=z.object({storyInput:z.string().min(4)}).safeParse({storyInput:'x'});
  const {body,status}=handle(result.error);
  assert.equal(status,400);
  assert.deepEqual(body.uiMessage,{key:'errors:validationFailed'});
  assert.equal(body.uiDetails[0].key,'validation:minString');
  assert.deepEqual(body.uiDetails[0].fieldPath,['storyInput']);
  assert.deepEqual(body.uiDetails[0].params,{minimum:4});
  assert.match(body.message,/至少 4 个字符/);
  assert.equal('input' in body.uiDetails[0],false);
});

test('application UI details are explicitly allowed but cannot change recovery state or the envelope',()=>{
  const descriptor={key:'errors:accessFailed'};
  const error=new AppError('原有公开说明',409,{uiMessage:descriptor,sourceActionUiMessage:{key:'errors:openSourcePage'},sourceRoute:'/novels/book',pauseKind:'manual_recovery',success:true,error:'forged',privateToken:'secret'});
  const {body,status}=handle(error);
  assert.equal(status,409);
  assert.equal(body.error,'原有公开说明');
  assert.equal(body.success,false);
  assert.equal(body.pauseKind,'manual_recovery');
  assert.deepEqual(body.uiMessage,descriptor);
  assert.deepEqual(body.sourceActionUiMessage,{key:'errors:openSourcePage'});
  assert.equal(body.privateToken,undefined);
});

test('upstream connection descriptors retain the existing status and public connection facts',()=>{
  const cause={code:'ECONNREFUSED',host:'provider.example',port:443};
  const {body,status}=handle(new Error('fetch failed',{cause}));
  assert.equal(status,502);
  assert.equal(body.uiMessage.key,'errors:upstreamConnection');
  assert.deepEqual(body.uiMessage.params,{target:'provider.example:443',code:'ECONNREFUSED'});
  assert.match(body.error,/provider\.example:443/);
});

test('character profile refinements identify the failed rule without sending rejected values', () => {
  const { characterProfileSaveSchema, characterProfileValueIssue } = require('@ai-novel/shared/types/director/characterProfile');
  const changes = [
    {field: 'name', before: '旧名', after: 'private\nname'},
    {field: 'role', before: '船长', after: ' '},
    {field: 'background', before: '', after: 'x'.repeat(12001)},
    {field: 'fear', before: 'private fear', after: 'private fear'},
  ];
  const result = characterProfileSaveSchema.safeParse({changes});
  assert.equal(result.success, false);
  const {body, status} = handle(result.error);
  assert.equal(status, 400);
  assert.equal(body.code, 'VALIDATION_ERROR');
  assert.deepEqual(body.uiDetails.map(issue => issue.key), [
    'validation:characterProfile.name', 'validation:characterProfile.role',
    'validation:characterProfile.fieldLength', 'validation:characterProfile.fieldChange',
  ]);
  body.uiDetails.forEach((issue, index) => {
    assert.deepEqual(issue.fieldPath, ['changes', index, 'after']);
    assert.ok(body.message.includes(issue.fallback));
  });
  assert.equal(characterProfileValueIssue('name', changes[0].after), '姓名须为 1–80 字的单行文字。');
  assert.doesNotMatch(JSON.stringify(body), /private|xxxx/);
  assert.deepEqual(characterProfileSaveSchema.parse({changes: [{field: 'role', before: '船长', after: ' 水手 '}]}),
    {changes: [{field: 'role', before: '船长', after: '水手'}]});
});

test('an unregistered custom refinement preserves its message and never forwards arbitrary issue parameters', () => {
  const schema = z.string().refine(() => false, {
    message: '上游校验说明 XYZ', params: { uiMessageKey: 'errors:serverError', secret: 'private' },
  });
  const {body} = handle(schema.safeParse('rejected input').error);
  assert.deepEqual(body.uiDetails, [{key: '', fieldPath: [], fallback: '上游校验说明 XYZ'}]);
  assert.equal(body.message, '上游校验说明 XYZ');
  assert.doesNotMatch(JSON.stringify(body), /rejected input|private|secret/);
});

test('type errors use the expected type when Zod omits its input and never expose rejected values', () => {
  const schema = z.object({storyInput: z.string(), number: z.number(), whole: z.int(), flag: z.boolean()});
  const wrongTypes = schema.safeParse({storyInput: 17, number: 'private', whole: 1.5, flag: null});
  const {body} = handle(wrongTypes.error);
  assert.deepEqual(body.uiDetails.map(issue => issue.key),
    ['validation:text', 'validation:number', 'validation:integer', 'validation:boolean']);
  assert.match(body.message, /故事想法输入：必须是文本/);
  assert.doesNotMatch(JSON.stringify(body), /private|不能为空/);
  const withInput = z.object({storyInput: z.string()});
  const missing = handle(withInput.safeParse({}, {reportInput: true}).error).body;
  assert.equal(missing.uiDetails[0].key, 'validation:required');
  const supplied = handle(withInput.safeParse({storyInput: {private: 'rejected'}}, {reportInput: true}).error).body;
  assert.equal(supplied.uiDetails[0].key, 'validation:text');
  assert.doesNotMatch(JSON.stringify(supplied), /private|rejected/);
});

test('exclusive and inclusive number bounds preserve the accepted endpoint in descriptors and legacy messages', () => {
  for (const [constraint, value, key, params, fallback] of [
    [z.number().positive(), 0, 'greaterThan', {minimum: 0}, '必须大于 0。'],
    [z.number().nonnegative(), -1, 'minNumber', {minimum: 0}, '不能小于 0。'],
    [z.number().lt(2.5), 2.5, 'lessThan', {maximum: 2.5}, '必须小于 2.5。'],
    [z.number().max(2.5), 3, 'maxNumber', {maximum: 2.5}, '不能大于 2.5。'],
  ]) {
    const {body, status} = handle(constraint.safeParse(value).error);
    assert.equal(status, 400);
    assert.equal(body.message, fallback);
    assert.deepEqual(body.uiDetails, [{key: 'validation:' + key, fieldPath: [], params, fallback}]);
  }
});

test('chapter-plan revision validation keeps the selected rule, chapter and field on the HTTP boundary', () => {
  const {chapterPlanRevisionSchema} = require('@ai-novel/shared/types/director/revision');
  const scenes = [1, 2, 3].map(key => ({
    key: String(key), title: '一幕', purpose: '目标', entryState: '起点', exitState: '终点', targetWordCount: 90,
  }));
  const edit = {baseRevision: 'r1', taskSheet: '任务', sceneCards: JSON.stringify({scenes}), targetWordCount: 270, mustAvoid: '避坑'};
  const batch = chapters => ({planVersionId: 'v1', chapters});
  const row = {chapterId: 'chapter', edit};
  for (const [request, key, fieldPath] of [
    [{...edit, sceneCards: '{'}, 'scenes', ['sceneCards']],
    [{...edit, targetWordCount: 2}, 'sceneMinimum', ['targetWordCount']],
    [batch([{...row, edit: {...edit, targetWordCount: 199}}]), 'minimumLength', ['chapters', 0, 'edit']],
    [batch([{...row, edit: {...edit, mustAvoid: ''}}]), 'avoid', ['chapters', 0, 'edit']],
    [batch([row, row]), 'duplicateChapter', ['chapters']],
    [batch([]), 'noChanges', []],
  ]) {
    const {body, status} = handle(chapterPlanRevisionSchema.safeParse(request).error);
    assert.equal(status, 400);
    assert.equal(body.uiDetails[0].key, 'validation:chapterPlan.' + key);
    assert.deepEqual(body.uiDetails[0].fieldPath, fieldPath);
    assert.doesNotMatch(JSON.stringify(body), /终点|避坑/);
  }
  assert.deepEqual(chapterPlanRevisionSchema.parse(batch([row])), batch([row]));
});

test('application errors retain localized details across HTTP and streaming without hiding provider diagnostics',()=>{
  const {publicErrorMessage}=require('../dist/middleware/errorHandler');
  const descriptor={key:'serviceErrors:bookNotFound'};
  const issue=new AppError('小说不存在。',404,{uiMessage:descriptor,privateField:'internal'});
  assert.deepEqual(publicErrorMessage(issue,'fallback','serviceErrors:streamFailed'),{error:issue.message,uiMessage:descriptor});
  assert.deepEqual(publicErrorMessage(new Error('provider detail'),'fallback','serviceErrors:streamFailed'),{error:'provider detail'});
  assert.deepEqual(publicErrorMessage(null,'fallback','serviceErrors:streamFailed'),{error:'fallback',uiMessage:{key:'serviceErrors:streamFailed'}});
  const details=[{key:'serviceErrors:checkParameters'}];
  const {body,status}=handle(new AppError('小说不存在。',409,'请检查请求参数后重试。',{uiMessage:descriptor,uiDetails:details}));
  assert.equal(status,409);
  assert.equal(body.message,'请检查请求参数后重试。');
  assert.deepEqual(body.uiDetails,details);
  assert.deepEqual(body.uiMessage,descriptor);
});

test('malformed JSON request bodies return 400 INVALID_JSON without server exception capture (#749)', async () => {
  const express = require('express');
  const { serverDiagnosticsRuntime } = require('../dist/platform/diagnostics');
  const originalCapture = serverDiagnosticsRuntime.captureServerException.bind(serverDiagnosticsRuntime);
  const originalConsoleError = console.error;
  const captured = [];
  const logged = [];
  serverDiagnosticsRuntime.captureServerException = (...args) => { captured.push(args); };
  console.error = (...args) => { logged.push(args); };

  try {
    const app = express();
    app.use(express.json());
    app.post('/api/novels', (_req, res) => res.json({ success: true }));
    app.post('/api/settings/custom-providers', (_req, res) => res.json({ success: true }));
    app.post('/api/llm/test', (_req, res) => res.json({ success: true }));
    app.use(errorHandler);

    const server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    try {
      const { port } = server.address();
      for (const path of ['/api/novels', '/api/settings/custom-providers', '/api/llm/test']) {
        const response = await fetch(`http://127.0.0.1:${port}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"title": "broken-secret-token"',
        });
        const payload = await response.json();
        assert.equal(response.status, 400);
        assert.equal(payload.success, false);
        assert.equal(payload.code, 'INVALID_JSON');
        assert.equal(payload.error, '请求体不是合法的 JSON。');
        assert.deepEqual(payload.uiMessage, { key: 'errors:invalidJson' });
        assert.equal(typeof payload.requestId, 'string');
        assert.doesNotMatch(JSON.stringify(payload), /broken-secret-token|model_request_rejected/);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    assert.equal(captured.length, 0);
    assert.equal(logged.length, 0);

    // Upstream model 400 errors must still map to 502 model_request_rejected.
    const upstream400 = handle(Object.assign(new Error('invalid model parameter'), { status: 400 }));
    assert.equal(upstream400.status, 502);
    assert.equal(upstream400.body.code, 'model_request_rejected');
    assert.equal(captured.length, 1);

    // Request body too large must still return 413 REQUEST_BODY_TOO_LARGE.
    const tooLarge = handle({ type: 'entity.too.large' });
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.body.code, 'REQUEST_BODY_TOO_LARGE');
  } finally {
    serverDiagnosticsRuntime.captureServerException = originalCapture;
    console.error = originalConsoleError;
  }
});
