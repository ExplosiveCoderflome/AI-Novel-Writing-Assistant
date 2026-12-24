require("./fixtures/compatibilitySettings.cjs");
const test=require('node:test'),assert=require('node:assert/strict');
const express=require('express');const {once}=require('node:events');
const {prisma}=require('../dist/db/prisma');
const auth=require('../dist/middleware/auth');
test.mock.method(auth,'authMiddleware',(_req,_res,next)=>next());
const router=require('../dist/routes/llm').default;
const {errorHandler}=require('../dist/middleware/errorHandler');
test("provider default is off initially and can be enabled and disabled through settings", async t => {
  const findRoutes = prisma.modelRouteConfig.findMany;
  t.after(() => { prisma.modelRouteConfig.findMany = findRoutes; });
  prisma.modelRouteConfig.findMany = async () => [];
  const app = express();
  app.use(express.json());
  app.use("/llm", router);
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const route = `http://127.0.0.1:${server.address().port}/llm/model-routes`;
  const save = value => fetch(route + "/output-limit", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ useProviderDefaultOutputLimit: value }),
  });
  const read = async () => (await (await fetch(route)).json()).data.useProviderDefaultOutputLimit;
  assert.equal(await read(), false);
  assert.equal((await save("true")).status, 400);
  for (const enabled of [true, false]) {
    const response = await save(enabled);
    assert.equal(response.status, 200);
    assert.equal(await read(), enabled);
  }
});

test('users can save an output allowance above the old administrative ceilings',async t=>{
 let saved;const original=prisma.modelRouteConfig.upsert;
 const originalTransaction=prisma.$transaction;
 prisma.modelRouteConfig.upsert=async input=>{saved=input.create;return saved;};
 prisma.$transaction=async callback=>callback({modelRouteConfig:prisma.modelRouteConfig,appSetting:prisma.appSetting});
 t.after(()=>{prisma.modelRouteConfig.upsert=original;prisma.$transaction=originalTransaction;});
 const app=express();app.use(express.json());app.use('/llm',router);app.use(errorHandler);
 const server=app.listen(0);await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url=`http://127.0.0.1:${server.address().port}/llm/model-routes`;
 const body={taskType:'writer',provider:'deepseek',model:'deepseek-flash',maxTokens:65536};
 const response=await fetch(url,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal(response.status,200);assert.equal(saved.maxTokens,65536);
 for(const maxTokens of [0,-1,1.5]){
  const invalid=await fetch(url,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...body,maxTokens})});
  assert.equal(invalid.status,400);
 }
 const old={find:prisma.appSetting.findMany,save:prisma.appSetting.upsert,transaction:prisma.$transaction};
 const settings=[];
 prisma.appSetting.findMany=async()=>[];
 prisma.appSetting.upsert=async input=>{settings.push(input.create);return input.create;};
 prisma.$transaction=async operations=>Promise.all(operations);
 try{
  const fallback=await fetch(url.replace('model-routes','structured-fallback'),{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({maxTokens:65536})});
  assert.equal(fallback.status,200);assert.equal((await fallback.json()).data.maxTokens,65536);
  assert.equal(settings.find(row=>row.key==='structuredFallback.maxTokens').value,'65536');
 }finally{prisma.appSetting.findMany=old.find;prisma.appSetting.upsert=old.save;prisma.$transaction=old.transaction;}
});

test('batch route save probes each unique provider and model',async t=>{
 const probe=require('../dist/llm/compatibility/probe');
 const probed=[];
 t.mock.method(probe,'probeIfEnabled',async input=>{probed.push(input);});
 const original=prisma.modelRouteConfig.upsert;
 const originalTransaction=prisma.$transaction;
 prisma.modelRouteConfig.upsert=async input=>input.create;
 prisma.$transaction=async callback=>callback({modelRouteConfig:prisma.modelRouteConfig,appSetting:prisma.appSetting});
 t.after(()=>{prisma.modelRouteConfig.upsert=original;prisma.$transaction=originalTransaction;});
 const app=express();app.use(express.json());app.use('/llm',router);app.use(errorHandler);
 const server=app.listen(0);await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const response=await fetch(`http://127.0.0.1:${server.address().port}/llm/model-routes/batch`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({routes:[
  {taskType:'planner',provider:'deepseek',model:'deepseek-flash',requestProtocol:'auto'},
  {taskType:'writer',provider:'deepseek',model:'deepseek-flash',requestProtocol:'auto'},
 ]})});
 assert.equal(response.status,200);
 assert.deepEqual(probed,[{provider:'deepseek',model:'deepseek-flash',requestProtocol:'auto'}]);
});
