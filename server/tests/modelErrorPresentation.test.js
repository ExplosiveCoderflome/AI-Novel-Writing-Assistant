const test = require('node:test');
const assert = require('node:assert/strict');
const { explainModelError, formatModelError } = require('@ai-novel/shared/errors');
const { summarizeStructuredOutputFailure } = require('../dist/llm/structuredInvoke');
const { normalizeFailureSummary } = require('../dist/services/task/taskSupport');
const { streamToSSE } = require('../dist/llm/streaming');

for (const [error, expectedCode] of [
  ['402 Insufficient Balance', 'model_balance_insufficient'],
  [{status: '402', message: 'Payment Required'}, 'model_balance_insufficient'],
  [{status: 429, error: {code: 'insufficient_quota'}}, 'model_quota_exhausted'],
  ['429 Too Many Requests', 'model_rate_limited'],
  ['401 Authentication Fails', 'model_authentication_failed'],
  [{status: 403}, 'model_permission_denied'],
  ['404 Not Found', 'model_endpoint_not_found'],
  [{status: 400, error: {code: 'context_length_exceeded'}}, 'model_context_too_long'],
  ['400 This model maximum context length has been exceeded', 'model_context_too_long'],
  [{status: 403, error: {code: 'content_policy_violation'}}, 'model_content_rejected'],
  [{code: 'ETIMEDOUT', message: 'fetch failed'}, 'model_request_timeout'],
  ['connect ETIMEDOUT', 'model_request_timeout'],
  ['connect ECONNREFUSED', 'model_connection_failed'],
  [new Error('fetch failed', {cause: {code: 'ECONNREFUSED'}}), 'model_connection_failed'],
  ['504 Gateway Timeout', 'model_request_timeout'],
  ['503 Service Unavailable', 'model_service_unavailable'],
  ['422 Invalid Parameters', 'model_request_rejected'],
]) test(`provider evidence explains ${expectedCode}`, () => {
  const result = explainModelError(error);
  assert.equal(result?.code, expectedCode);
  assert.match(result.description, /请/);
  assert.match(formatModelError(error), /模型/);
});

test('SDK JSON bodies and structured diagnostic evidence survive wrapping and cycles', () => {
  const wrapped = new Error('structured call failed');
  wrapped.cause = {body: JSON.stringify({error: {code: 'insufficient_quota'}})};
  wrapped.cause.cause = wrapped;
  assert.equal(explainModelError(wrapped).code, 'model_quota_exhausted');
  assert.equal(explainModelError({diagnostics: {response: {httpStatus: 401}}}).code, 'model_authentication_failed');
});

test('public workflow messages, unknown errors and chapter budgets retain their own meaning', () => {
  for (const message of ['本章剩余额度不足，请确认是否追加。', '请在导演台确认完稿检查，再导出全书。',
    '角色不存在。', 'private database diagnostic', '正文第 402 段需要检查。']) {
    assert.equal(formatModelError(message), null);
    assert.equal(normalizeFailureSummary(message), message);
  }
  const error = Object.assign(new Error('本次调用预算不足，需从作品页确认后继续。'), {name: 'ProductionBudgetExceededError'});
  assert.equal(formatModelError(error), null);
  const message = formatModelError('402 Insufficient Balance');
  assert.equal(formatModelError(message), null);
});

test('stored task summaries and structured failures explain balance and rate limits consistently', () => {
  for (const message of ['402 Insufficient Balance', '429 Too Many Requests']) {
    assert.equal(normalizeFailureSummary(message), formatModelError(message));
    assert.equal(summarizeStructuredOutputFailure({error: message}).summary, formatModelError(message));
  }
});

test('streaming failures explain SDK errors while retaining already-emitted content', async () => {
  const chunks = [];
  const response = {writableEnded: false, setHeader() {}, flushHeaders() {}, write: value => chunks.push(value),
    end() { this.writableEnded = true; }};
  async function* stream() {
    yield {content: '已生成的片段'};
    throw Object.assign(new Error('provider rejected the request'), {status: 402});
  }
  await streamToSSE(response, stream());
  const frames = chunks.map(chunk => JSON.parse(chunk.slice(6)));
  assert.equal(frames[0].content, '已生成的片段');
  assert.equal(frames[1].type, 'error');
  assert.match(frames[1].error, /账户余额不足.*充值/);
  assert.equal(frames.some(frame => frame.type === 'done'), false);
});
