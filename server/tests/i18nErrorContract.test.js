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
