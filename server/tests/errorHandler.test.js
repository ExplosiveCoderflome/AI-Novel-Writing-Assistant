const test=require('node:test'),assert=require('node:assert/strict');
const {errorHandler,AppError}=require('../dist/middleware/errorHandler');
function handle(error){let body,status,header;const original=console.error;console.error=()=>{};
 try{errorHandler(error,{method:'GET',originalUrl:'/read'}, {locals:{},setHeader:(_key,value)=>{header=value;},status:code=>{status=code;return {json:value=>{body=value;}};}},()=>{});}
 finally{console.error=original;}return {body,status,header};}
test('unknown errors expose a generic message and correlation id, never SQL or private paths',()=>{
 const result=handle(Error('SELECT secret FROM C:/private.db api-key=123'));
 assert.equal(result.status,500);assert.equal(result.body.error,'服务器错误，请稍后重试。');
 assert.match(result.body.requestId,/^[0-9a-f-]{36}$/);assert.equal(result.header,result.body.requestId);
 for(const part of ['SELECT','private.db','api-key'])assert.ok(!JSON.stringify(result.body).includes(part));
});
test('explicit application errors retain their public message and machine-readable code',()=>{
 const error=new AppError('请补齐模型上下文配置。',503);error.code='production_model_capability_missing';
 const result=handle(error);assert.equal(result.status,503);assert.equal(result.body.error,error.message);assert.equal(result.body.code,error.code);
});
test('explicit structured details pass through but cannot overwrite the error envelope',()=>{
 const error=new AppError('第 2 章有一步结果待确认。',409,{pauseKind:'manual_recovery',unknownClaims:{chapterId:'chapter-2',chapterOrder:2},
  success:true,error:'forged',requestId:'forged'});
 const result=handle(error);
 assert.equal(result.status,409);assert.equal(result.body.error,error.message);
 assert.equal(result.body.pauseKind,'manual_recovery');assert.deepEqual(result.body.unknownClaims,{chapterId:'chapter-2',chapterOrder:2});
 assert.equal(result.body.success,false);assert.notEqual(result.body.requestId,'forged');
 assert.match(result.body.requestId,/^[0-9a-f-]{36}$/);
});

test('upstream balance failures include an explanation and correlation id without exposing credentials',()=>{
 const error=Object.assign(Error('402 Insufficient Balance key=sk-private'),{status:402});
 const result=handle(error);
 assert.equal(result.status,402);assert.equal(result.body.code,'model_balance_insufficient');
 assert.match(result.body.error,/账户余额不足.*充值/);
 assert.ok(!result.body.error.includes('sk-private'));assert.equal(result.body.requestId,result.header);
});

test('provider authentication errors keep application access verification separate',()=>{
 const result=handle(Object.assign(Error('Incorrect API key'),{status:401}));
 assert.equal(result.status,502);assert.match(result.body.error,/密钥验证失败/);
 const publicError=new AppError('请输入访问密码。',401);
 assert.equal(handle(publicError).body.error,publicError.message);
 assert.equal(handle(publicError).status,401);
});

test('upstream errors wrapped by generic errors retain their specific cause',()=>{
 const result=handle(new Error('generation failed',{cause:{response:{status:429,data:{error:{code:'insufficient_quota'}}}}}));
 assert.equal(result.status,429);assert.match(result.body.error,/可用额度已耗尽/);
 const timeout=handle(new Error('fetch failed',{cause:{code:'ETIMEDOUT'}}));
 assert.equal(timeout.status,504);assert.match(timeout.body.error,/响应超时/);
});
