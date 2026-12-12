"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { mkdtemp, readFile, readdir } = require("node:fs/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { DatabaseSync } = require("node:sqlite");
const { loadConfig } = require("../src/config.cjs");
const { createModelGateway } = require("../src/models/gateway.cjs");
const { ModelLedger } = require("../src/models/ledger.cjs");

async function listen(server) {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return "http://127.0.0.1:" + server.address().port;
}

function stop(server) {
  return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
}

async function fixture(t, opts = {}) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "novel-demo-model-"));
  const calls = [];
  let reply = (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [], usage: { total_tokens: 7 } }));
  };
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks)), path: req.url });
    reply(req, res);
  });
  const origin = await listen(upstream);
  const config = { ...loadConfig({}), dataDir, modelBaseURL: origin + "/unused",
    allowedProviderHosts: ["a.example.com", "b.example.com", "c.example.com", "new.example.com", "api.deepseek.com", "api.openai.com"],
    modelApiKey: "forbidden-platform-default", model: "fixture-text", maxOutputTokens: 16, maxModelQueue: 0,
    modelPollMs: 300, keyWaitMs: 3000, ...opts };
  const visitors = new Map(["A", "B"].map(id => [id, { id, status: "ready", expiresAt: Date.now() + 60000 }]));
  const gateway = createModelGateway(config, { getVisitor: id => visitors.get(id) }, {
    resolveHost: async () => [{ address:"8.8.8.8", family:4 }],
    transport: (url, init) => fetch(origin + new URL(url).pathname, init),
  });
  const app = http.createServer((req,res) => {
    if (req.url.startsWith("/api/demo/model")) void gateway.browserHandler(req,res,visitors.get(req.headers["test-owner"]));
    else void gateway.handler(req,res);
  });
  const url = await listen(app);
  gateway.setAddress(url);
  function browser(id, route="", method="GET", body, signal) {
    return fetch(url+"/api/demo/model"+route,{method,headers:{"test-owner":id,"content-type":"application/json"},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal});
  }
  const profiles=Object.fromEntries([...visitors.keys()].map(id=>[id,{baseURL:"https://"+id.toLowerCase()+".example.com/v1",
    model:config.model,contextWindow:8192}]));
  const secrets={A:"byok-mock-access-A", B:"byok-mock-access-B"};
  for(const id of visitors.keys()) assert.equal((await browser(id,"","PUT",profiles[id])).status,200);
  const keys = Object.fromEntries([...visitors.values()].map(visitor => [visitor.id, gateway.modelAccess(visitor)]));
  function rawCall(key, body = {}, route = "/chat/completions", options = {}) {
    const input = route === "/responses" ? { input: "一句开场白" } : { messages: [{ role: "user", content: "一句开场白" }] };
    return fetch(url + "/internal/model/v1" + route, { method: "POST",
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify({ ...input, ...body }), ...options });
  }
  async function call(key,body,route,options) {
    const stopPolling=new AbortController();
    const id=Object.keys(keys).find(id=>keys[id].key===key);
    const grant=async()=>{
      if(!id)return;
      for(;;){
        const poll=await browser(id,"/requests","GET",undefined,stopPolling.signal);
        if(!poll.ok)return;
        const {requests}=await poll.json();
        if(requests.length){
          await browser(id,"/requests/"+requests[0].id+"/authorize","POST",{apiKey:secrets[id]},stopPolling.signal);
          return;
        }
      }
    };
    const authorization=grant().catch(error=>{if(!stopPolling.signal.aborted)throw error;});
    try{return await rawCall(key,body,route,options);}
    finally{stopPolling.abort();await authorization;}
  }
  function rows() {
    const db = new DatabaseSync(path.join(dataDir, "usage.sqlite"), { readOnly: true });
    try { return db.prepare("SELECT visitorId, reserved, settled, status FROM ModelReservation ORDER BY createdAt, rowid").all(); }
    finally { db.close(); }
  }
  let closing;
  function close() {
    return closing ??= (async () => { await stop(app); await stop(upstream); await gateway.close(); })();
  }
  t.after(close);
  return { config, calls, keys, profiles, secrets, visitors, gateway, browser, call, rawCall, close, rows, reply(fn) { reply = fn; } };
}

test("只接纳有效访客，固定模型并截短输出上限，密钥只交给模拟供应商", async t => {
  const f = await fixture(t);
  assert.notEqual(f.keys.A.key, f.keys.B.key);
  assert.ok(!JSON.stringify(f.keys).includes(f.config.modelApiKey));
  assert.equal((await f.call("unknown")).status, 401);
  f.visitors.get("B").expiresAt = Date.now() - 1;
  assert.equal((await f.call(f.keys.B.key)).status, 401);
  assert.equal(f.calls.length, 0);
  assert.equal(f.rows().length, 0);
  const chat = await f.call(f.keys.A.key, { model: "caller-model", max_completion_tokens: 200 });
  assert.equal(chat.status, 200);
  assert.ok(!(await chat.text()).includes(f.config.modelApiKey));
  const responses = await f.call(f.keys.A.key, { model: "caller-model", max_output_tokens: 200 }, "/responses");
  assert.equal(responses.status, 200);
  assert.equal(f.calls[0].auth, "Bearer " + f.secrets.A);
  assert.equal(f.calls[0].body.model, f.config.model);
  assert.equal(f.calls[0].body.max_completion_tokens ?? f.calls[0].body.max_tokens, 16);
  assert.equal(f.calls[1].body.model, f.config.model);
  assert.equal(f.calls[1].body.max_output_tokens, 16);
  assert.deepEqual(f.rows().map(row => [row.visitorId, row.settled, row.status]), [["A", 7, "settled"], ["A", 7, "settled"]]);
});

test("并发在供应商入口前限制，访客和全站请求总数独立", async t => {
  const f = await fixture(t, { maxModelConcurrency: 1, maxModelQueue: 0, maxVisitorRequests: 1, maxGlobalRequests: 2 });
  let sent, finish;
  const arrived = new Promise(resolve => { sent = resolve; });
  f.reply((_req, res) => {
    finish = () => { res.writeHead(200, { "content-type": "application/json" }); res.end('{"usage":{"total_tokens":5}}'); };
    sent();
  });
  const first = f.call(f.keys.A.key);
  try {
    await arrived;
    for (const key of [f.keys.A.key, f.keys.B.key]) {
      const busy = await f.call(key);
      assert.equal(busy.status, 429);
      assert.equal((await busy.json()).error.code, "DEMO_MODEL_BUSY");
    }
    assert.equal(f.calls.length, 1);
  } finally { finish(); }
  assert.equal((await first).status, 200);
  f.reply((_req, res) => { res.end('{"usage":{"total_tokens":5}}'); });
  assert.equal((await f.call(f.keys.A.key)).status, 429);
  assert.equal((await f.call(f.keys.B.key)).status, 200);
  f.config.maxVisitorRequests = 10;
  assert.equal((await f.call(f.keys.A.key)).status, 429);
  assert.equal(f.calls.length, 2);
});

test("流中断且供应商未返回用量时保留预留，重启后访客和全站 token 限额继续生效", async t => {
  const f = await fixture(t);
  f.reply((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"开场"}}]}\n\n');
  });
  const abort = new AbortController();
  const stream = await f.call(f.keys.A.key, { stream: true }, "/chat/completions", { signal: abort.signal });
  const reader = stream.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /开场/);
  abort.abort();
  for (let i = 0; i < 100 && f.gateway.isBusy("A"); i++) await delay(10);
  assert.equal(f.gateway.isBusy("A"), false);
  const [record] = f.rows();
  assert.equal(record.status, "unknown");
  assert.equal(record.settled, null);
  assert.ok(record.reserved > 16);
  await f.close();
  const ledger = new ModelLedger({ ...f.config, maxVisitorTokens: record.reserved, maxGlobalTokens: record.reserved + 5 });
  try {
    assert.throws(() => ledger.reserve("another-A", "A", 1), { code: "DEMO_MODEL_QUOTA" });
    ledger.reserve("another-B", "B", 5);
    assert.throws(() => ledger.reserve("final-B", "B", 1), { code: "DEMO_MODEL_QUOTA" });
  } finally { ledger.close(); }
  assert.equal(f.calls.length, 1);
});

test("模型服务拒绝 Key、拒绝参数或限流时给出对应提示，供应商回显不泄露", async t => {
  const f = await fixture(t);
  for (const [upstream, expected, code, hint] of [
    [401, 502, "DEMO_UPSTREAM_AUTH", /检查 Key 及权限/],
    [403, 502, "DEMO_UPSTREAM_AUTH", /检查 Key 及权限/],
    [400, 502, "DEMO_UPSTREAM_REQUEST", /服务地址、模型名称和请求参数/],
    [404, 502, "DEMO_UPSTREAM_REQUEST", /服务地址、模型名称和请求参数/],
    [429, 429, "DEMO_UPSTREAM_ERROR", /限流/],
    [500, 502, "DEMO_UPSTREAM_ERROR", /暂时无法完成/],
  ]) {
    f.reply((req, res) => {
      res.writeHead(upstream, { "content-type": "application/json", "x-diagnostic": req.headers.authorization });
      res.end(JSON.stringify({ error: { message: "VendorDiagnostic " + req.headers.authorization } }));
    });
    const failed = await f.call(f.keys.A.key);
    assert.equal(failed.status, expected);
    assert.equal(failed.headers.get("x-diagnostic"), null);
    const body = await failed.text();
    assert.ok(!body.includes(f.secrets.A));
    assert.ok(!body.includes("VendorDiagnostic"));
    const {error} = JSON.parse(body);
    assert.equal(error.code, code);
    assert.match(error.message, hint);
    const status = await (await f.browser("A")).json();
    assert.equal(status.feedback.profileVersion, status.profileVersion);
    assert.deepEqual(status.feedback.lastFailure, { code, message:error.message, at:status.feedback.lastFailure.at });
    assert.ok(Number.isFinite(status.feedback.lastFailure.at));
    const other = await (await f.browser("B")).json();
    assert.equal(other.feedback.lastFailure, null);
  }
});

test("连接反馈在授权轮询可见，仅属于本次配置，并忽略同地址重填 Key 前发出的结果", async t => {
  const f = await fixture(t);
  const initial = await (await f.browser("A")).json();
  assert.deepEqual(initial.feedback, {profileVersion:initial.profileVersion, lastSuccessAt:null, lastFailure:null});
  assert.equal((await f.call(f.keys.A.key)).status, 200);
  const success = (await (await f.browser("A", "/requests")).json()).feedback;
  assert.ok(success.lastSuccessAt > 0);
  assert.equal(success.lastFailure, null);
  let started, finish;
  const dispatched = new Promise(resolve => { started = resolve; });
  f.reply((_req, res) => {
    finish = () => { res.writeHead(401); res.end("private supplier diagnostics"); };
    started();
  });
  const stale = f.call(f.keys.A.key);
  await dispatched;
  try {
    const reset = await (await f.browser("A", "", "PUT", f.profiles.A)).json();
    assert.deepEqual(reset.feedback, initial.feedback);
  } finally { finish(); }
  assert.equal((await stale).status, 502);
  assert.deepEqual((await (await f.browser("A")).json()).feedback, initial.feedback);

  f.reply((_req, res) => { res.writeHead(403); res.end(); });
  assert.equal((await f.call(f.keys.A.key)).status, 502);
  assert.equal((await (await f.browser("A", "/requests")).json()).feedback.lastFailure.code, "DEMO_UPSTREAM_AUTH");
  f.reply((_req, res) => { res.end('{"usage":{"total_tokens":3}}'); });
  assert.equal((await f.call(f.keys.A.key)).status, 200);
  const recovered = (await (await f.browser("A")).json()).feedback;
  assert.equal(recovered.lastFailure, null);
  assert.ok(recovered.lastSuccessAt > 0);
  const changed = await (await f.browser("A", "", "PUT", {...f.profiles.A, model:"replacement"})).json();
  assert.notEqual(changed.profileVersion, initial.profileVersion);
  assert.deepEqual(changed.feedback, {profileVersion:changed.profileVersion, lastFailure:null, lastSuccessAt:null});
  assert.equal((await (await f.browser("A", "", "DELETE")).json()).feedback, undefined);
});

test("保留正文结构化输出与应用内函数契约，禁用远程工具及跨调用历史", async t => {
  const f = await fixture(t);
  const schema = { type: "object", additionalProperties: false, properties: { title: { type: "string" } }, required: ["title"] };
  const format = { type: "json_schema", json_schema: { name: "chapter", schema, strict: true } };
  const tools = [{ type: "function", function: { name: "read_summary", parameters: schema } }];
  const chat = await f.call(f.keys.A.key, { n: 3, store: true, response_format: format, tools });
  assert.equal(chat.status, 200);
  assert.deepEqual(f.calls[0].body.response_format, format);
  assert.deepEqual(f.calls[0].body.tools, tools);
  assert.equal(f.calls[0].body.n, 1);
  assert.equal(f.calls[0].body.store, false);
  const history = await f.call(f.keys.A.key, { previous_response_id: "prior-demo-response" }, "/responses");
  assert.equal(history.status, 400);
  const remoteTool = await f.call(f.keys.A.key, { tools: [{ type: "web_search_preview" }] }, "/responses");
  assert.equal(remoteTool.status, 400);
  assert.equal(f.calls.length, 1);
  assert.equal(f.rows().length, 1);
});

test("两个协议在流末尾返回实际用量时分别按供应商记录结算", async t => {
  const f = await fixture(t);
  f.reply((req, res) => {
    const frame = req.url.endsWith("/responses")
      ? { type: "response.completed", response: { usage: { input_tokens: 8, output_tokens: 3 } } }
      : { choices: [], usage: { total_tokens: 9 } };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end("data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n");
  });
  for (const route of ["/chat/completions", "/responses"]) {
    const response = await f.call(f.keys.A.key, { stream: true }, route);
    assert.match(await response.text(), /\[DONE\]/);
  }
  assert.equal(f.calls[0].body.stream_options.include_usage, true);
  assert.deepEqual(f.rows().map(row => row.settled), [9, 11]);
});

test("每个物理请求独占授权，两位访客的事件、凭据、上游和重复授权相互隔离", async t => {
  const f=await fixture(t);
  const jobs=Object.fromEntries(["A","B"].map(id=>[id,f.rawCall(f.keys[id].key)]));
  const events={};
  for(const id of ["A","B"]){
    const reply=await f.browser(id,"/requests");
    const {requests}=await reply.json();
    assert.equal(requests.length,1);
    events[id]=requests[0];
    assert.equal(events[id].baseURL,f.profiles[id].baseURL);
    assert.deepEqual(Object.keys(events[id]).sort(),["id","model","baseURL","profileVersion","deadline"].sort());
  }
  assert.notEqual(events.A.id,events.B.id);
  assert.equal(f.rows().length,0);
  const grant=(id,event,apiKey)=>f.browser(id,"/requests/"+event.id+"/authorize","POST",{apiKey});
  assert.equal((await grant("B",events.A,"different-secret")).status,404);
  for(const id of ["A","B"]){
    const accepted=await grant(id,events[id],f.secrets[id]);
    assert.deepEqual(await accepted.json(),{authorized:true});
    assert.equal((await jobs[id]).status,200);
    assert.equal((await grant(id,events[id],f.secrets[id])).status,404);
  }
  assert.deepEqual(f.calls.map(call=>call.auth),["Bearer "+f.secrets.A,"Bearer "+f.secrets.B]);
  assert.equal(f.calls.length,2);
  assert.equal(f.rows().length,2);
  await f.close();
  const files=await readdir(f.config.dataDir);
  for(const name of files){
    const bytes=await readFile(path.join(f.config.dataDir,name));
    for(const value of [f.secrets.A,f.secrets.B,f.profiles.A.baseURL,f.profiles.B.baseURL,f.profiles.A.model]){
      assert.equal(bytes.includes(Buffer.from(value)),false);
    }
  }
});

test("无浏览器的调用到期后免预留且不沿用前次 Key；重启要求重建非秘密模型配置",async t=>{
  const f=await fixture(t,{keyWaitMs:100});
  assert.equal((await f.call(f.keys.A.key)).status,200);
  const unanswered=await f.rawCall(f.keys.A.key);
  assert.equal(unanswered.status,412);
  assert.equal((await unanswered.json()).error.code,"DEMO_KEY_REQUIRED");
  assert.equal(f.calls.length,1);
  assert.equal(f.rows().length,1);
  assert.equal(f.gateway.isBusy("A"),false);
  await f.close();
  const restarted=createModelGateway(f.config,{getVisitor:id=>f.visitors.get(id)});
  try{
    restarted.setAddress("http://127.0.0.1:3000");
    assert.equal(restarted.modelAccess(f.visitors.get("A")),null);
  }finally{await restarted.close();}
});

test("同一配置幂等，失败的更换保持旧授权，成功更换和撤销使旧请求失效",async t=>{
  const f=await fixture(t);
  const id="A";
  const original=await (await f.browser(id)).json();
  f.config.beforeModelChange=async()=>{throw Object.assign(new Error("正在保存作品。"),{status:409});};
  const same=await f.browser(id,"","PUT",f.profiles.A);
  assert.equal((await same.json()).profileVersion,original.profileVersion);
  assert.equal((await f.browser(id,"","PUT",{...f.profiles.A,apiKey:"never-in-profile"})).status,400);
  const oldCall=f.rawCall(f.keys.A.key);
  const [oldEvent]=(await (await f.browser(id,"/requests")).json()).requests;
  const next={...f.profiles.A,baseURL:"https://new.example.com/v1"};
  assert.equal((await f.browser(id,"","PUT",next)).status,409);
  assert.equal((await (await f.browser(id)).json()).pendingCount,1);
  delete f.config.beforeModelChange;
  assert.equal((await f.browser(id,"","PUT",next)).status,200);
  assert.equal((await oldCall).status,412);
  const staleGrant=await f.browser(id,"/requests/"+oldEvent.id+"/authorize","POST",{apiKey:"old-provider-test-key"});
  assert.equal(staleGrant.status,404);
  assert.equal((await f.rawCall(f.keys.A.key)).status,401);
  f.keys.A=f.gateway.modelAccess(f.visitors.get(id));
  const otherCall=f.rawCall(f.keys.A.key);
  assert.equal((await (await f.browser(id,"/requests")).json()).requests.length,1);
  assert.equal((await (await f.browser(id,"","DELETE")).json()).configured,false);
  assert.equal((await otherCall).status,412);
  assert.equal(f.rows().length,0);
  assert.equal(f.calls.length,0);
});

test("忘记模型后，已经发送的请求正常保存结果与用量；后续旧凭据失效",async t=>{
  const f=await fixture(t);
  let entered,finish;
  const dispatched=new Promise(resolve=>{entered=resolve;});
  f.reply((_req,res)=>{
    finish=()=>{res.writeHead(200,{"content-type":"application/json"});res.end('{"text":"结尾","usage":{"total_tokens":12}}');};
    entered();
  });
  const work=f.call(f.keys.A.key);
  try {
    await dispatched;
    const revoked=await f.browser("A","","DELETE");
    assert.equal((await revoked.json()).configured,false);
    assert.equal((await f.rawCall(f.keys.A.key)).status,401);
  }finally{finish();}
  assert.equal((await (await work).json()).text,"结尾");
  assert.equal(f.rows()[0].settled,12);
});

test("关闭网关同时释放排队、浏览器待授权和长轮询，未发出的请求免预留",async t=>{
  const f=await fixture(t,{maxModelConcurrency:1,maxModelQueue:2});
  const waiting=f.rawCall(f.keys.A.key);
  assert.equal((await (await f.browser("A","/requests")).json()).requests.length,1);
  const queued=f.rawCall(f.keys.B.key);
  const poll=f.browser("B","/requests");
  for(let i=0;i<100&&!f.gateway.isBusy("B");i++)await delay(5);
  assert.equal(f.gateway.isBusy("B"),true);
  await f.gateway.close();
  assert.equal((await waiting).status,412);
  assert.equal((await queued).status,429);
  assert.equal((await (await poll).json()).configured,false);
  assert.equal(f.gateway.isBusy("A"),false);
  assert.equal(f.gateway.isBusy("B"),false);
  assert.equal(f.rows().length,0);
  assert.equal(f.calls.length,0);
});

test("连接测试验证有效与无效密钥，不写入账本也不保存凭据", async t => {
  const f = await fixture(t);
  const okRes = await f.browser("A", "/test", "POST", {
    ...f.profiles.A,
    apiKey: f.secrets.A,
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.ok(Number.isFinite(okBody.latencyMs) && okBody.latencyMs >= 1);
  assert.equal(f.calls[0].auth, "Bearer " + f.secrets.A);
  assert.equal(f.rows().length, 0);

  f.reply((_req, res) => {
    res.writeHead(401, { "content-type": "application/json" });
    res.end('{"error":"bad key"}');
  });
  const authFail = await f.browser("A", "/test", "POST", {
    ...f.profiles.A,
    apiKey: "wrong-key",
  });
  assert.equal(authFail.status, 200);
  const failBody = await authFail.json();
  assert.equal(failBody.ok, false);
  assert.equal(failBody.code, "DEMO_UPSTREAM_AUTH");

  const badEndpoint = await f.browser("A", "/test", "POST", {
    baseURL: "http://127.0.0.1/v1",
    model: f.config.model,
    contextWindow: 8192,
    apiKey: f.secrets.A,
  });
  assert.equal(badEndpoint.status, 400);
});
