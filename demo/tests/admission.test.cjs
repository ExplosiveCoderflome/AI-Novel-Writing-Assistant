const test=require('node:test');const assert=require('node:assert/strict');
const {ModelAdmission}=require('../src/models/admission.cjs');
test('bounded model waiting preserves per-visitor isolation and admits another visitor',async()=>{
  const gate=new ModelAdmission({maxModelConcurrency:2,maxModelQueue:2,modelTimeoutMs:10000});
  const a=await gate.acquire('a');let resumed=false;
  const nextA=gate.acquire('a').then(release=>{resumed=true;return release;});
  const b=await gate.acquire('b');assert.equal(resumed,false);assert.equal(gate.count(),2);
  a();const releaseA=await nextA;assert.equal(resumed,true);assert.equal(gate.count(),2);
  b();releaseA();assert.equal(gate.count(),0);gate.close();
});
test('queue caps, disconnected callers and shutdown do not consume a model slot',async()=>{
  const gate=new ModelAdmission({maxModelConcurrency:1,maxModelQueue:1,modelTimeoutMs:10000});
  const a=await gate.acquire('a');const controller=new AbortController();
  const waiting=gate.acquire('b',controller.signal);await assert.rejects(gate.acquire('c'),{code:'DEMO_MODEL_BUSY'});
  controller.abort();await assert.rejects(waiting);assert.equal(gate.busy('b'),false);
  const last=gate.acquire('c');gate.close();await assert.rejects(last);a();assert.equal(gate.count(),0);
});
