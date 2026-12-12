"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const https=require("node:https");
const {EventEmitter}=require("node:events");
const {Readable}=require("node:stream");
const {normalizeProfile,resolveEndpoint,publicAddress,sendPinned}=require("../src/models/endpoint.cjs");
const {responseGuard}=require("../src/models/responseGuard.cjs");
const profile=baseURL=>normalizeProfile({baseURL,model:"test-model",contextWindow:8192},{allowedHosts:null});

test("公网 HTTPS 接受普通 IPv4/IPv6，拒绝本机、保留地址和混合 DNS 结果",async()=>{
  assert.equal(profile("https://models.example.com/v1/").baseURL,"https://models.example.com/v1");
  assert.equal(profile("https://models.example.com:443/v1").baseURL,"https://models.example.com/v1");
  for (const input of ["http://models.example.com/v1","https://localhost/v1","https://127.0.0.1",
    "https://[::1]","https://[::ffff:127.0.0.1]","https://169.254.169.254",
    "https://models.example.com:8443/v1","https://key@models.example.com","https://models.example.com?key=fixture"]) {
    assert.throws(()=>profile(input),{code:"DEMO_INVALID_ENDPOINT"});
  }
  for (const ip of ["10.1.2.3","172.17.0.1","192.168.0.1","100.64.0.1","fc00::1","fe80::1",
    "2001:db8::1","2002:7f00:1::","64:ff9b::7f00:1","224.0.0.1"]) assert.equal(publicAddress(ip),false);
  const publicRows=[{address:"8.8.8.8",family:4},{address:"2001:4860:4860::8888",family:6}];
  assert.deepEqual(await resolveEndpoint("https://models.example.com",async()=>publicRows),publicRows);
  await assert.rejects(resolveEndpoint("https://models.example.com",async()=>[...publicRows,{address:"::1",family:6}]),{code:"DEMO_INVALID_ENDPOINT"});
});

test("每次请求重新解析；物理连接与 TLS 保留原主机，仅连接已核验地址，重定向不跟随",async t=>{
  const url="https://models.example.com/v1/chat/completions";
  const result=[{address:"8.8.8.8",family:4}];
  const vetted=await resolveEndpoint(url,async()=>result);
  await assert.rejects(resolveEndpoint(url,async()=>[{address:"127.0.0.1",family:4}]),{code:"DEMO_INVALID_ENDPOINT"});
  let count=0;
  t.mock.method(https,"request",(actual,options,receive)=>{
    count++;
    assert.equal(actual,url);
    assert.equal(options.agent,false);
    assert.equal(options.rejectUnauthorized,true);
    options.lookup("models.example.com",{},(error,ip,family)=>{assert.ifError(error);assert.equal(ip,"8.8.8.8");assert.equal(family,4);});
    const req=new EventEmitter();
    req.end=()=>receive(Object.assign(Readable.from([]),{statusCode:302,headers:{location:"https://different.example.com"}}));
    return req;
  });
  const response=await sendPinned(url,{headers:{},body:"{}",signal:new AbortController().signal},vetted);
  assert.equal(response.ok,false);
  await response.body.cancel();
  assert.equal(count,1);
});

test("供应商在成功流中意外回显 Key 时跨分片截断，正常文本无需等待流结束",()=>{
  const guard=responseGuard("a-private-test-key");
  try {
    assert.equal(guard.push(Buffer.from("data: opening\n\n")).toString(),"data: opening\n\n");
    assert.equal(guard.push(Buffer.from("log: a-private-")).toString(),"log: ");
    assert.throws(()=>guard.push(Buffer.from("test-key")));
  } finally { guard.dispose(); }
});
