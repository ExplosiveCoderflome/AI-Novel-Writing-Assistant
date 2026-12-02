const {randomBytes, randomUUID, timingSafeEqual} = require('node:crypto');
const {ModelLedger} = require('./ledger.cjs');
const {textRequest} = require('./contract.cjs');
const {ModelAdmission} = require('./admission.cjs');

function json(res, status, message, code) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  res.end(JSON.stringify({error:{message, type:'demo_limit',code}}));
}
function usageTokens(value) {
  const usage = value?.usage;
  const count = usage?.total_tokens ?? (Number.isFinite(usage?.input_tokens) && Number.isFinite(usage?.output_tokens) ? usage.input_tokens + usage.output_tokens : undefined);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}
function createModelGateway(config, registry) {
  const ledger = new ModelLedger(config);
  const admission = new ModelAdmission(config);
  const keys = new Map();
  const busy = new Map();
  const controllers = new Set();
  const idleWaiters = new Set();
  let totalActive = 0;
  let closing = false;
  let baseURL;
  function modelAccess(visitor) {
    let entry = keys.get(visitor.id);
    if (!entry) { entry = randomBytes(32).toString('hex'); keys.set(visitor.id, entry); }
    if (!baseURL) throw new Error('Model gateway has not started.');
    return {key:entry, baseURL, model:config.model, provider:'openai'};
  }
  async function handler(req, res) {
    let chargedId;
    let visitorId;
    let acquired = false;
    let releaseSlot;
    try {
      if(closing) {json(res,503,'体验服务正在关闭。','DEMO_CLOSING');return;}
      if (req.method !== 'POST' || !['/internal/model/v1/chat/completions','/internal/model/v1/responses'].includes(req.url)) {
        json(res,404,'接口不可用。','DEMO_MODEL_ROUTE'); return;
      }
      const token = /^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1] || '';
      for (const [id, secret] of keys) {
        if (token.length === secret.length && timingSafeEqual(Buffer.from(token),Buffer.from(secret))) { visitorId=id; break; }
      }
      const visitor = visitorId && registry.getVisitor(visitorId);
      if (!visitor || visitor.status !== 'ready' || visitor.expiresAt <= Date.now()) {
        json(res,401,'体验会话无效或已到期。','DEMO_SESSION_EXPIRED'); return;
      }
      if (!config.modelApiKey) { json(res,503,'体验模型尚未配置。','DEMO_MODEL_UNCONFIGURED'); return; }
      const waiting=new AbortController();const cancelWait=()=>waiting.abort();res.once('close',cancelWait);
      try{releaseSlot=await admission.acquire(visitorId,waiting.signal);}finally{res.off('close',cancelWait);}
      if(closing||res.destroyed)return;
      if(visitor.expiresAt<=Date.now()){json(res,401,'体验会话已到期。','DEMO_SESSION_EXPIRED');return;}
      totalActive++; busy.set(visitorId, (busy.get(visitorId)||0)+1); acquired=true;
      let size=0; const chunks=[];
      for await (const chunk of req) {
        size+=chunk.length;
        if (size>config.maxRequestBytes) { const error=new Error('本次写作上下文过大。'); error.status=413; throw error; }
        chunks.push(chunk);
      }
      const input=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const responses=req.url.endsWith('/responses');
      const {body,output}=textRequest(input,responses,config.model,config.maxOutputTokens);
      await config.assertModelStorage?.(visitor);
      const currentVisitor=registry.getVisitor(visitorId);
      if(!currentVisitor||currentVisitor.status!=='ready'||currentVisitor.expiresAt<=Date.now()) {
        json(res,401,'体验会话无效或已到期。','DEMO_SESSION_EXPIRED');return;
      }
      const encoded=JSON.stringify(body);
      chargedId=randomUUID();
      ledger.reserve(chargedId,visitorId,Buffer.byteLength(encoded)+output);
      const controller=new AbortController();
      controllers.add(controller);
      const abort=()=>controller.abort();
      res.on('close',abort);
      const timer=setTimeout(()=>{abort();res.destroy();},config.modelTimeoutMs);
      let observed;
      let received=0;
      let pending='';
      try {
        const upstream=await fetch(config.modelBaseURL+(responses?'/responses':'/chat/completions'),{
          method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${config.modelApiKey}`},
          body:encoded,signal:controller.signal,redirect:'error',
        });
        if(!upstream.ok) {
          await upstream.body?.cancel();
          json(res,upstream.status===429?429:502,'模型服务暂时无法完成请求，请从作品页检查结果后重试。','DEMO_UPSTREAM_ERROR');
          return;
        }
        const isStream=(upstream.headers.get('content-type')||'').includes('text/event-stream');
        res.writeHead(upstream.status,{'content-type':isStream?'text/event-stream':'application/json; charset=utf-8','cache-control':'no-store','x-accel-buffering':'no'});
        for await (const chunk of upstream.body || []) {
          received+=chunk.length;
          if (received>config.maxResponseBytes) throw new Error('Model response limit exceeded.');
          if (!res.write(chunk)) await new Promise((resolve,reject)=>{
            const cleanup=()=>{res.off('drain',drain);res.off('close',closed);controller.signal.removeEventListener('abort',closed);};
            const drain=()=>{cleanup();resolve();};const closed=()=>{cleanup();reject(new Error('Client closed.'));};
            res.once('drain',drain);res.once('close',closed);controller.signal.addEventListener('abort',closed,{once:true});
            if(controller.signal.aborted||res.destroyed)closed();
          });
          pending+=Buffer.from(chunk).toString('utf8');
          if (isStream) {
            const lines=pending.split('\n'); pending=lines.pop()||'';
            for (const line of lines) if (line.startsWith('data: ')) {
              try {const value=JSON.parse(line.slice(6)); observed=usageTokens(value) ?? usageTokens(value.response) ?? observed;} catch {}
            }
            if (pending.length>262144) pending='';
          } else if (pending.length>config.maxResponseBytes) throw new Error('Model response limit exceeded.');
        }
        if (!isStream) {try {observed=usageTokens(JSON.parse(pending));} catch {}}
        res.end();
      } finally {clearTimeout(timer);controllers.delete(controller);res.off('close',abort);ledger.settle(chargedId,observed);chargedId=undefined;}
    } catch (error) {
      if(chargedId) ledger.settle(chargedId,undefined);
      const status=error.statusCode||error.status;
      json(res,status||502,status?error.message:'模型连接中断，请从作品页检查已保存结果。',error.code||'DEMO_MODEL_ERROR');
    } finally {
      if(acquired) {totalActive--;busy.set(visitorId,Math.max(0,(busy.get(visitorId)||1)-1));if(!totalActive)for(const resolve of idleWaiters)resolve();}
      releaseSlot?.();
    }
  }
  return {handler,modelAccess,isBusy:id=>admission.busy(id),
    setAddress:origin=>{baseURL=origin+'/internal/model/v1';},close:async()=>{
      closing=true;admission.close();for(const controller of controllers)controller.abort();
      if(totalActive)await new Promise(resolve=>idleWaiters.add(resolve));
      idleWaiters.clear();ledger.close();
    }};
}
module.exports={createModelGateway,usageTokens};
