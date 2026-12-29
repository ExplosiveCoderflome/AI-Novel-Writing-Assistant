const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
require('./fixtures/providerLifecycleIsolation.cjs');
const { rows } = require('./fixtures/compatibilitySettings.cjs');
const { prisma } = require('../dist/db/prisma');
const factory = require('../dist/llm/factory');
const catalog = require('../dist/llm/modelCatalog');
const { llmConnectivityService } = require('../dist/llm/connectivity');
const { completeQuickSetup } = require('../dist/modules/setup/onboarding/application/QuickSetupService');
const { EmbeddingService } = require('../dist/services/rag/EmbeddingService');
const { getEmbeddingConnection } = require('../dist/services/settings/RagEmbeddingConnection');
const { createApp } = require('../dist/app');
const providers = new Map();
const routes = new Map();
const record = provider => ({ provider, key: 'writing-secret', baseURL: 'https://writer.invalid/v1', model: 'writing-model',
  displayName: '中文厂商', authMode: 'bearer', hiddenModels: '["hidden"]', isActive: true, reasoningEnabled: false });
const save = async ({ where, create, update }) => {
  const value = rows.has(where.key) ? update.value ?? rows.get(where.key) : create.value;
  rows.set(where.key, value);
  return { key: where.key, value };
};
prisma.appSetting.upsert = save;
Object.assign(prisma.aPIKey, {
  findMany: async () => [...providers.values()],
  findUnique: async ({ where }) => providers.get(where.provider) ?? null,
  create: async ({ data }) => {
    assert.ok(!providers.has(data.provider));
    providers.set(data.provider, data);
    return data;
  },
  update: async ({ where, data }) => {
    assert.ok(providers.has(where.provider));
    const current = providers.get(where.provider);
    for (const field of [
      'baseURL', 'key', 'model', 'authMode', 'displayName', 'isActive',
      'reasoningEnabled', 'reasoningEffort', 'hiddenModels', 'concurrencyLimit', 'requestIntervalMs',
    ]) {
      if (where[field] !== undefined && (current[field] ?? (field === 'hiddenModels' ? '[]' : null)) !== where[field]) {
        throw Object.assign(new Error('No matching provider'), { code: 'P2025' });
      }
    }
    const next = { ...current, ...data };
    providers.set(where.provider, next);
    return next;
  },
  upsert: async ({ where, create, update }) => providers.has(where.provider)
    ? prisma.aPIKey.update({ where, data: update }) : prisma.aPIKey.create({ data: create }),
  delete: async ({ where }) => providers.delete(where.provider),
});
Object.assign(prisma.modelRouteConfig, {
  findUnique: async ({ where }) => routes.get(where.taskType) ?? null,
  findMany: async ({ where }) => [...routes.values()].filter(row => row.provider === where.provider),
  upsert: async ({ where, create, update }) => {
    const next = routes.has(where.taskType) ? { ...routes.get(where.taskType), ...update } : create;
    routes.set(where.taskType, next);
    return next;
  },
});
let root;
test.before(async t => {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  root = `http://127.0.0.1:${server.address().port}/api/settings`;
  t.after(() => server.close());
});
test.beforeEach(() => {
  providers.clear(); routes.clear(); rows.clear(); rows.set('rag.enabled', 'false');
});
async function request(method, path, body, status = 200) {
  const response = await fetch(root + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

test('#608 RAG writes and dispatches independently; unbound writer still uses the task route', async t => {
  const writer = record('deepseek');
  providers.set(writer.provider, writer);
  routes.set('writer', { taskType: 'writer', provider: 'deepseek', model: 'writer-route', temperature: 0.7, maxTokens: 16384 });
  const before = await factory.resolveLLMClientOptions(undefined, { taskType: 'writer' });
  assert.equal(before.model, 'writer-route');
  assert.equal(before.maxTokens, 16384);
  assert.equal((await getEmbeddingConnection('deepseek')).apiKey, writer.key);
  const { ragServices } = require('../dist/services/rag');
  t.mock.method(ragServices.ragWorker, 'start', () => {});
  const enqueue = t.mock.method(ragServices.ragIndexService, 'enqueueReindex', async scope => {
    assert.equal(scope, 'all');
    return { count: 9 };
  });
  const settings = (await request('GET', '/rag')).data;
  const body = { ...settings, enabled: true, autoReindexOnChange: true, embeddingProvider: 'deepseek', embeddingModel: 'embedding-test',
    embeddingApiKey: 'independent-secret', embeddingBaseURL: 'https://vector.invalid/v1' };
  const saved = await request('PUT', '/rag', body);
  assert.equal(saved.data.reindexQueuedCount, 9);
  assert.doesNotMatch(JSON.stringify([saved, await request('GET', '/rag')]), /independent-secret|writing-secret/);
  assert.deepEqual(providers.get('deepseek'), record('deepseek'));
  const after = await factory.resolveLLMClientOptions(undefined, { taskType: 'writer' });
  for (const field of ['provider', 'model', 'baseURL', 'apiKey', 'maxTokens']) assert.equal(after[field], before[field]);
  const service = new EmbeddingService();
  service.fetchWithTimeout = async (url, init) => {
    assert.equal(url, body.embeddingBaseURL + '/embeddings');
    assert.equal(init.headers.Authorization, 'Bearer independent-secret');
    return Response.json({ data: [{ embedding: [1, 2] }] });
  };
  assert.deepEqual((await service.embedTexts(['query'])).vectors, [[1, 2]]);
  t.mock.method(catalog, 'getProviderModels', async (_, options) => {
    assert.equal(options.isolated, true);
    assert.equal(options.apiKey, body.embeddingApiKey);
    assert.equal(options.baseURL, body.embeddingBaseURL);
    return ['embedding-test'];
  });
  assert.ok((await request('GET', '/rag/models/deepseek')).data.models.includes('embedding-test'));
  await request('PUT', '/rag', { ...body, embeddingApiKey: undefined, embeddingBaseURL: 'https://other.invalid/v1' });
  assert.equal((await getEmbeddingConnection('deepseek')).apiKey, undefined);
  assert.equal(enqueue.mock.callCount(), 1);
  const inactive = { ...record('custom_dormant'), isActive: false };
  providers.set(inactive.provider, inactive);
  await request('PUT', '/rag', { ...body, enabled: false, embeddingProvider: inactive.provider });
  assert.equal(providers.get(inactive.provider).isActive, false);
  assert.equal((await getEmbeddingConnection(inactive.provider)).apiKey, body.embeddingApiKey);
});

test('#609 both creation paths allocate fresh IDs; reuse must be explicit', async t => {
  const original = { ...record('custom_provider'), isActive: false };
  providers.set(original.provider, original);
  const selection = JSON.stringify({ provider: 'openai', model: 'selected' });
  rows.set('llm.currentSelection', selection);
  const route = { taskType: 'writer', provider: 'openai', model: 'existing', maxTokens: 65536, temperature: 0.6 };
  routes.set('writer', route);
  t.mock.method(llmConnectivityService, 'testConnection', async () => ({ plain: { ok: true }, structured: { ok: true } }));
  const input = { providerKind: 'custom', customProviderName: '中文厂商', model: 'new-model', apiKey: 'new-key', baseURL: 'https://new.invalid/v1' };
  const result = await completeQuickSetup(input);
  assert.equal(result.provider, 'custom_provider_2');
  assert.deepEqual(result.activeSelection, { provider: 'openai', model: 'selected', temperature: 0.7 });
  assert.deepEqual(providers.get(original.provider), { ...record('custom_provider'), isActive: false });
  assert.equal(rows.get('llm.currentSelection'), selection);
  assert.deepEqual(routes.get('writer'), route);
  assert.equal(routes.get('planner').provider, result.provider);
  t.mock.method(catalog, 'refreshProviderModels', async () => ({ models: ['new-model'], resolvedBaseURL: input.baseURL }));
  t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const created = await request('POST', '/custom-providers', { name: '中文厂商', model: input.model, baseURL: input.baseURL }, 201);
  assert.equal(created.data.provider, 'custom_provider_3');
  rows.delete('llm.currentSelection');
  const initialized = await completeQuickSetup({ ...input, customProviderName: '初始自定义厂商' });
  assert.deepEqual(initialized.activeSelection, {
    provider: initialized.provider,
    model: input.model,
    temperature: 0.7,
  });
  assert.deepEqual(JSON.parse(rows.get('llm.currentSelection')), initialized.activeSelection);
  rows.set('llm.currentSelection', selection);
  await assert.rejects(completeQuickSetup({ ...input, provider: 'custom_missing' }), { statusCode: 404 });
  await completeQuickSetup({ ...input, provider: original.provider });
  assert.equal(providers.get(original.provider).model, input.model);
  assert.equal(providers.get(original.provider).hiddenModels, original.hiddenModels);
});

test('#611 deletion and deactivation share all reference checks and see fallback changes immediately', async () => {
  const id = 'custom_referenced';
  providers.set(id, record(id));
  for (const [source, expected] of [['route', 'Route'], ['selection', 'Default'], ['rag', 'Retrieval'], ['fallback', 'Fallback']]) {
    routes.clear(); rows.clear(); rows.set('rag.enabled', String(source === 'rag'));
    if (source === 'route') routes.set('writer', { provider: id, taskType: 'writer' });
    if (source === 'selection') rows.set('llm.currentSelection', JSON.stringify({ provider: id, model: 'selected' }));
    if (source === 'rag') rows.set('rag.embeddingProvider', id);
    if (source === 'fallback') { rows.set('structuredFallback.enabled', 'true'); rows.set('structuredFallback.provider', id); }
    const removed = await request('DELETE', '/custom-providers/' + id, undefined, 400);
    const disabled = await request('PUT', '/api-keys/' + id, { isActive: false }, 400);
    for (const result of [removed, disabled]) assert.match(JSON.stringify(result), new RegExp('providerUsedBy' + expected));
    assert.equal(providers.get(id).isActive, true);
  }
  rows.set('structuredFallback.enabled', 'false');
  await request('DELETE', '/custom-providers/' + id, undefined, 400);
  rows.set('structuredFallback.provider', 'openai');
  rows.set('rag.embeddingProvider', id);
  rows.set('rag.embeddingConnection.v1.' + id, '{}');
  const compat = require('../dist/llm/compatibility');
  const identity = { provider: id, model: 'model' };
  rows.set('modelCompatibility.autoProbe.' + id, 'true');
  rows.set('modelCompatibility.probe.' + compat.identityKey(identity), '{}');
  await compat.saveCapability(identity, { ...compat.builtinCapability(identity), source: 'user_override' });
  await request('DELETE', '/custom-providers/' + id);
  assert.equal(providers.has(id), false);
  assert.equal(compat.resolveCapability(identity).source, 'builtin_default');
  assert.notEqual((await request('GET', '/rag')).data.embeddingProvider, id);
  assert.doesNotMatch(JSON.stringify([...rows]), /custom_referenced/);
});

test('#612 local changes and removal do not refresh; remote errors keep save success', async t => {
  const provider = record('openai');
  providers.set(provider.provider, provider);
  const refresh = t.mock.method(catalog, 'refreshProviderModels', async () => { throw new Error('offline'); });
  const put = body => request('PUT', '/api-keys/openai', body);
  for (const body of [{ reasoningEnabled: true }, { reasoningEffort: 'high' }, { hiddenModels: ['unused'] },
    { concurrencyLimit: 3, requestIntervalMs: 10 }, { model: provider.model, key: provider.key, baseURL: provider.baseURL }]) {
    assert.deepEqual((await put(body)).warnings, []);
  }
  assert.equal(refresh.mock.callCount(), 0);
  for (const body of [{ key: 'changed' }, { baseURL: 'https://new.invalid/v1', key: 'changed-2' }, { refreshModels: true }]) {
    const result = await put(body);
    assert.match(result.uiMessage.key, /:modelManagement.saved$/);
    assert.equal(result.warnings.length, 1);
  }
  const start = performance.now();
  assert.match((await put({ isActive: false })).uiMessage.key, /removed$/);
  assert.ok(performance.now() - start < 200);
  await put({ concurrencyLimit: 2 });
  assert.equal(providers.get('openai').isActive, false);
  assert.equal(refresh.mock.callCount(), 3);
});

test('prepareEmbeddingConnection returns a 400 AppError when baseURL is missing (P3-01)', async () => {
  const { prepareEmbeddingConnection } = require('../dist/services/settings/RagEmbeddingConnection');
  const { AppError } = require('../dist/middleware/errorHandler');
  await assert.rejects(
    () => prepareEmbeddingConnection({ embeddingProvider: 'custom_missing_url', embeddingApiKey: 'sk-embed' }),
    (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.statusCode, 400);
      assert.equal(error.details?.uiMessage?.key, 'knowledge:completion.probe.missingAddress');
      return true;
    },
  );
});

async function modelEndpoint(t, reply) {
  const paths = [];
  const server = require('node:http').createServer((req, res) => {
    paths.push(req.url);
    const [status, raw] = reply(req.url);
    res.writeHead(status, { 'content-type': raw.startsWith('<') ? 'text/html' : 'application/json' });
    res.end(raw);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { paths, baseURL: 'http://127.0.0.1:' + server.address().port };
}

const htmlPage = [200, '<!doctype html><html>private-diagnostic</html>'];
const catalogResponse = [200, JSON.stringify({ data: [{ id: 'gpt-4o' }] })];
const preview = (baseURL, status) => request('POST', '/custom-providers/models', { baseURL }, status);

test('provider address: HTML root resolves /v1 for preview, creation and saved configuration', async t => {
  t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const { paths, baseURL } = await modelEndpoint(t, path => path === '/v1/models' ? catalogResponse : htmlPage);
  const { data } = await preview(baseURL + '/');
  assert.deepEqual(data, { models: ['gpt-4o'], defaultModel: 'gpt-4o', resolvedBaseURL: baseURL + '/v1' });
  const created = await request('POST', '/custom-providers', { name: '测试路径', baseURL }, 201);
  assert.equal(providers.get(created.data.provider).baseURL, baseURL + '/v1');
  assert.equal(created.data.baseURL, baseURL + '/v1');
  assert.deepEqual(paths, ['/models', '/v1/models', '/models', '/v1/models']);
});

test('provider address: both HTML responses return safe Chinese 400 without the response body', async t => {
  const { paths, baseURL } = await modelEndpoint(t, () => htmlPage);
  const result = await preview(baseURL, 400);
  assert.equal(result.uiMessage.key, 'serviceErrors:modelEndpointRetryHtml');
  assert.match(result.error, /原地址.*网页.*\/v1.*网页/);
  assert.doesNotMatch(JSON.stringify(result), /private-diagnostic/);
  assert.deepEqual(paths, ['/models', '/v1/models']);
});

test('provider address: authentication failures are 400, not replayed or echoed', async t => {
  const { paths, baseURL } = await modelEndpoint(t, () => [401, 'private-diagnostic']);
  const result = await preview(baseURL, 400);
  assert.equal(result.uiMessage.key, 'serviceErrors:modelEndpointAuth');
  assert.match(result.error, /401.*鉴权.*API Key/);
  assert.doesNotMatch(JSON.stringify(result), /private-diagnostic/);
  assert.deepEqual(paths, ['/models']);
});

test('provider address: empty, invalid JSON, 404 and 405 probe only the same path with /v1', async t => {
  for (const failure of [[200, '{"data":[]}'], [200, 'bad-json'], [404, ''], [405, '']]) {
    const { paths, baseURL } = await modelEndpoint(t, path => path === '/prefix/v1/models' ? catalogResponse : failure);
    assert.equal((await preview(baseURL + '/prefix/')).data.resolvedBaseURL, baseURL + '/prefix/v1');
    assert.deepEqual(paths, ['/prefix/models', '/prefix/v1/models']);
  }
});

test('provider address: direct success and explicit /v1 or /models never get a duplicate suffix', async t => {
  const { paths, baseURL } = await modelEndpoint(t, path => path === '/models' ? catalogResponse : htmlPage);
  assert.equal((await preview(baseURL)).data.resolvedBaseURL, baseURL);
  await preview(baseURL + '/v1/', 400);
  await preview(baseURL + '/v1/models/', 400);
  assert.deepEqual(paths, ['/models', '/v1/models', '/v1/models']);
});

test('provider address: network and timeout errors give distinct 400 reasons without retry', async t => {
  const transport = require('../dist/services/settings/modelProxy');
  const fetchMock = t.mock.method(transport, 'modelFetch', async () => { throw new TypeError('fetch failed'); });
  assert.match((await preview('http://127.0.0.1', 400)).error, /连接.*网络/);
  fetchMock.mock.mockImplementation(async () => { throw new DOMException('aborted', 'AbortError'); });
  assert.match((await preview('http://127.0.0.1', 400)).error, /超时/);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('provider address: /llm/test turns a failed HTML connection into a safe path hint without replay', async t => {
  const probe = t.mock.method(llmConnectivityService, 'testConnection', async () => ({
    plain: { ok: false }, error: 'Unexpected token <, <!doctype html>private-diagnostic',
  }));
  const result = await request('POST', '/../llm/test', {
    provider: 'custom_preview', model: 'gpt-4o', baseURL: 'http://127.0.0.1', probeMode: 'plain',
  }, 400);
  assert.match(result.error, /网页.*\/v1/);
  assert.doesNotMatch(result.error, /private-diagnostic/);
  assert.equal(probe.mock.callCount(), 1);
});

test('provider address: explicit refresh corrects the stored URL alongside the model list', async t => {
  const { baseURL } = await modelEndpoint(t, path => path === '/v1/models' ? catalogResponse : htmlPage);
  const provider = 'custom_correctable';
  providers.set(provider, { ...record(provider), baseURL, key: null });
  const result = await request('POST', '/api-keys/' + provider + '/refresh-models', {});
  assert.deepEqual(result.data.models, ['gpt-4o']);
  assert.equal(providers.get(provider).baseURL, baseURL + '/v1');
});

test('provider address: a second failure includes both reasons and redacts upstream diagnostics', async t => {
  const { baseURL } = await modelEndpoint(t, path => path === '/v1/models' ? [403, 'private-diagnostic'] : htmlPage);
  const result = await preview(baseURL, 400);
  assert.match(result.error, /原地址.*网页.*\/v1.*403.*鉴权/);
  assert.deepEqual(result.uiMessage, {
    key: 'serviceErrors:modelEndpointRetryAuth', params: { status: 403 },
  });
  assert.doesNotMatch(result.error, /private-diagnostic/);
});

test('provider address: editing a provider probes and returns the corrected address', async t => {
  const probe = t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const { baseURL } = await modelEndpoint(t, path => path === '/v1/models' ? catalogResponse : htmlPage);
  const provider = 'custom_editable';
  providers.set(provider, { ...record(provider), key: null });
  const result = await request('PUT', '/api-keys/' + provider, { baseURL });
  assert.equal(result.data.baseURL, baseURL + '/v1');
  assert.equal(providers.get(provider).baseURL, baseURL + '/v1');
  assert.equal(probe.mock.calls[0].arguments[0].baseURL, baseURL + '/v1');
});

test('provider address: a real SDK connection to an HTML-only root gives a /v1 hint', async t => {
  const { baseURL, paths } = await modelEndpoint(t, () => htmlPage);
  const result = await request('POST', '/../llm/test', {
    provider: 'custom_preview', model: 'gpt-4o', baseURL, authMode: 'none',
    requestProtocol: 'openai_compatible', probeMode: 'plain',
  }, 400);
  assert.ok(paths.includes('/chat/completions'), JSON.stringify(paths));
  assert.match(result.error, /\/v1/);
  assert.doesNotMatch(result.error, /private-diagnostic/);
});

test('provider address: a newer edit prevents stale discovery from overwriting or probing the previous endpoint', async t => {
  const probe = t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const provider = 'custom_concurrent';
  const newer = 'https://newer.invalid/v1';
  providers.set(provider, { ...record(provider), key: null });
  const { baseURL } = await modelEndpoint(t, path => {
    if (path !== '/v1/models') return htmlPage;
    providers.set(provider, { ...providers.get(provider), baseURL: newer });
    return catalogResponse;
  });
  const conflict = await request('PUT', '/api-keys/' + provider, { baseURL }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  assert.equal(providers.get(provider).baseURL, newer);
  assert.equal(probe.mock.callCount(), 0);
});

test('provider address: Anthropic preview does not probe OpenAI paths', async t => {
  const { baseURL, paths } = await modelEndpoint(t, () => htmlPage);
  const result = await request('POST', '/custom-providers/models', { baseURL, requestProtocol: 'anthropic' }, 400);
  assert.equal(result.uiMessage.key, 'serviceErrors:modelEndpointHtml');
  assert.deepEqual(paths, ['/models']);
});

test('provider address: model fetch failures expose bilingual uiMessage descriptors per status and kind', async t => {
  for (const [status, raw, key, params] of [
    [404, '', 'serviceErrors:modelEndpointNotFound', { status: 404 }],
    [405, '', 'serviceErrors:modelEndpointMethodNotAllowed', { status: 405 }],
    [408, '', 'serviceErrors:modelEndpointHttpTimeout', { status: 408 }],
    [504, '', 'serviceErrors:modelEndpointHttpTimeout', { status: 504 }],
    [429, '', 'serviceErrors:modelEndpointRateLimited', { status: 429 }],
    [500, '', 'serviceErrors:modelEndpointServiceError', { status: 500 }],
    [200, 'bad-json', 'serviceErrors:modelEndpointInvalidJson', undefined],
    [200, '{"data":[]}', 'serviceErrors:modelEndpointEmptyList', undefined],
  ]) {
    const { baseURL } = await modelEndpoint(t, () => [status, raw]);
    const result = await preview(baseURL + '/v1', 400);
    assert.equal(result.uiMessage.key, key, `${status} ${raw}`);
    assert.deepEqual(result.uiMessage.params, params);
  }
  const transport = require('../dist/services/settings/modelProxy');
  const fetchMock = t.mock.method(transport, 'modelFetch', async () => { throw new TypeError('fetch failed'); });
  assert.equal((await preview('http://127.0.0.1/v1', 400)).uiMessage.key, 'serviceErrors:modelEndpointNetwork');
  fetchMock.mock.mockImplementation(async () => { throw new DOMException('aborted', 'AbortError'); });
  assert.equal((await preview('http://127.0.0.1/v1', 400)).uiMessage.key, 'serviceErrors:modelEndpointRequestTimeout');
});

test('provider address: retrying a non-auth HTML failure maps every second-path kind to a retry uiMessage', async t => {
  for (const [status, raw, key, params] of [
    [404, '', 'serviceErrors:modelEndpointRetryNotFound', { status: 404 }],
    [405, '', 'serviceErrors:modelEndpointRetryMethodNotAllowed', { status: 405 }],
    [408, '', 'serviceErrors:modelEndpointRetryHttpTimeout', { status: 408 }],
    [429, '', 'serviceErrors:modelEndpointRetryRateLimited', { status: 429 }],
    [500, '', 'serviceErrors:modelEndpointRetryServiceError', { status: 500 }],
    [200, 'bad-json', 'serviceErrors:modelEndpointRetryInvalidJson', undefined],
    [200, '{"data":[]}', 'serviceErrors:modelEndpointRetryEmptyList', undefined],
  ]) {
    const { baseURL } = await modelEndpoint(t, path => path === '/v1/models' ? [status, raw] : htmlPage);
    const result = await preview(baseURL, 400);
    assert.equal(result.uiMessage.key, key, `${status} ${raw}`);
    assert.deepEqual(result.uiMessage.params, params);
    assert.equal(result.uiMessage.params?.error, undefined);
  }
});

test('provider address: missing URL stays distinct from an invalid URL format', async () => {
  const { refreshProviderModels, ModelFetchError } = require('../dist/llm/modelCatalog');
  await assert.rejects(
    () => refreshProviderModels('custom_preview', undefined, ''),
    (error) => {
      assert.ok(error instanceof ModelFetchError);
      assert.equal(error.uiMessage?.key, 'serviceErrors:modelEndpointMissingUrl');
      return true;
    },
  );
  await assert.rejects(
    () => refreshProviderModels('custom_preview', undefined, 'not-a-url'),
    (error) => {
      assert.ok(error instanceof ModelFetchError);
      assert.equal(error.uiMessage?.key, 'serviceErrors:modelEndpointUrlInvalid');
      return true;
    },
  );
});

test('provider address: connection test hints carry bilingual uiMessage descriptors', async t => {
  const root = 'http://127.0.0.1';
  const testConnection = t.mock.method(llmConnectivityService, 'testConnection', async () => ({
    plain: { ok: false }, error: '模型连接已建立，但返回了空正文。',
  }));
  const post = () => request('POST', '/../llm/test', {
    provider: 'custom_preview', model: 'gpt-4o', baseURL: root, probeMode: 'plain',
  }, 400);
  assert.equal((await post()).uiMessage.key, 'serviceErrors:modelConnectionEmptyRoot');
  testConnection.mock.mockImplementation(async () => ({ plain: { ok: false }, error: 'HTTP 404 not found' }));
  assert.equal((await post()).uiMessage.key, 'serviceErrors:modelConnectionNotFound');
  testConnection.mock.mockImplementation(async () => ({ plain: { ok: false }, error: 'not valid JSON response' }));
  assert.equal((await post()).uiMessage.key, 'serviceErrors:modelConnectionInvalidJson');
  const timeout = new Error('aborted');
  timeout.name = 'AbortError';
  testConnection.mock.mockImplementation(async () => { throw timeout; });
  assert.equal((await post()).uiMessage.key, 'serviceErrors:modelConnectionTimeout');
  testConnection.mock.mockImplementation(async () => { throw new TypeError('fetch failed'); });
  assert.equal((await post()).uiMessage.key, 'serviceErrors:modelConnectionNetwork');
  testConnection.mock.mockImplementation(async () => { throw new Error('rate limit exceeded'); });
  assert.equal((await post()).uiMessage.key, 'errors:modelService.model_rate_limited');
});

test('provider address: PUT conflict leaves submitted edits, protocol and cache untouched', async t => {
  const probe = t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const reload = t.mock.method(factory, 'reloadProviderSecretCache', async () => {});
  const provider = 'custom_atomic_conflict';
  const original = { ...record(provider), key: null, model: 'original-model', displayName: 'Original', baseURL: 'https://old.invalid/' };
  providers.set(provider, original);
  const newer = 'https://newer.invalid/v1';
  const { baseURL } = await modelEndpoint(t, path => {
    if (path !== '/v1/models') return htmlPage;
    providers.set(provider, { ...providers.get(provider), baseURL: newer });
    return catalogResponse;
  });
  const conflict = await request('PUT', '/api-keys/' + provider, {
    baseURL,
    key: 'submitted-key',
    model: 'submitted-model',
    displayName: 'Submitted',
    requestProtocol: 'openai_compatible',
  }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  const stored = providers.get(provider);
  assert.equal(stored.baseURL, newer);
  assert.equal(stored.key, null);
  assert.equal(stored.model, 'original-model');
  assert.equal(stored.displayName, 'Original');
  assert.equal(stored.availableModels, undefined);
  assert.equal(rows.has('provider.requestProtocol.' + provider), false);
  assert.equal(probe.mock.callCount(), 0);
  assert.equal(reload.mock.callCount(), 0);
});

test('provider address: refresh-models rejects concurrent key, model or authMode edits with the same baseURL', async t => {
  for (const [field, value] of [['key', 'rotated-key'], ['model', 'rotated-model'], ['authMode', 'x-api-key']]) {
    const provider = 'custom_guard_' + field;
    const { baseURL } = await modelEndpoint(t, path => {
      if (path !== '/v1/models') return htmlPage;
      providers.set(provider, { ...providers.get(provider), [field]: value });
      return catalogResponse;
    });
    providers.set(provider, { ...record(provider), key: 'original-key', model: 'original-model', baseURL });
    const conflict = await request('POST', '/api-keys/' + provider + '/refresh-models', {}, 409);
    assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
    const stored = providers.get(provider);
    assert.equal(stored[field], value);
    assert.equal(stored.baseURL, baseURL);
    assert.equal(stored.availableModels, undefined);
  }
});

test('provider address: refresh-models rejects concurrent request protocol changes', async t => {
  const provider = 'custom_protocol_conflict';
  const { baseURL } = await modelEndpoint(t, path => {
    if (path !== '/v1/models') return htmlPage;
    rows.set('provider.requestProtocol.' + provider, 'anthropic');
    return catalogResponse;
  });
  providers.set(provider, { ...record(provider), key: null, baseURL });
  const conflict = await request('POST', '/api-keys/' + provider + '/refresh-models', {}, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  assert.equal(providers.get(provider).baseURL, baseURL);
  assert.equal(rows.get('provider.requestProtocol.' + provider), 'anthropic');
});

test('provider address: two identical concurrent refresh-models both succeed after /v1 resolution', async t => {
  const provider = 'custom_parallel_refresh';
  let release;
  const waitForSecond = new Promise(resolve => { release = resolve; });
  let arrivals = 0;
  const server = require('node:http').createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      arrivals += 1;
      if (arrivals === 1) await waitForSecond;
      else release();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'gpt-4o' }] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><html></html>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const baseURL = 'http://127.0.0.1:' + server.address().port;
  providers.set(provider, { ...record(provider), key: null, baseURL });
  const [first, second] = await Promise.all([
    request('POST', '/api-keys/' + provider + '/refresh-models', {}),
    request('POST', '/api-keys/' + provider + '/refresh-models', {}),
  ]);
  assert.deepEqual(first.data.models, ['gpt-4o']);
  assert.deepEqual(second.data.models, ['gpt-4o']);
  assert.equal(first.data.resolvedBaseURL, baseURL + '/v1');
  assert.equal(second.data.resolvedBaseURL, baseURL + '/v1');
  assert.equal(providers.get(provider).baseURL, baseURL + '/v1');
  assert.equal(arrivals, 2);
});

test('provider address: cross-address PUT does not treat resolved /v1 as an equivalent for concurrent edits', async t => {
  const probe = t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const provider = 'custom_cross_address_guard';
  providers.set(provider, {
    ...record(provider), key: null, model: 'original-model', displayName: 'Original', baseURL: 'https://old.invalid/',
  });
  let endpointBase = '';
  const { baseURL } = await modelEndpoint(t, path => {
    if (path !== '/v1/models') return htmlPage;
    providers.set(provider, {
      ...providers.get(provider),
      baseURL: endpointBase + '/v1',
      model: 'concurrent-model',
      displayName: 'Concurrent',
    });
    return catalogResponse;
  });
  endpointBase = baseURL;
  const conflict = await request('PUT', '/api-keys/' + provider, {
    baseURL,
    model: 'submitted-model',
    displayName: 'Submitted',
  }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  const stored = providers.get(provider);
  assert.equal(stored.baseURL, baseURL + '/v1');
  assert.equal(stored.model, 'concurrent-model');
  assert.equal(stored.displayName, 'Concurrent');
  assert.equal(probe.mock.callCount(), 0);
});

test('provider address: failed refreshModels still rejects concurrent request protocol changes', async t => {
  const provider = 'custom_protocol_conflict_on_failed_refresh';
  providers.set(provider, { ...record(provider), key: null, baseURL: 'https://writer.invalid/v1' });
  t.mock.method(catalog, 'refreshProviderModels', async () => {
    rows.set('provider.requestProtocol.' + provider, 'anthropic');
    throw new Error('offline');
  });
  const conflict = await request('PUT', '/api-keys/' + provider, {
    refreshModels: true,
    model: 'kept-model',
  }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  assert.equal(providers.get(provider).model, 'writing-model');
  assert.equal(rows.get('provider.requestProtocol.' + provider), 'anthropic');
});

test('provider address: slow PUT rejects concurrent non-connection field edits', async t => {
  const probe = t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const provider = 'custom_non_connection_guard';
  let endpointBase = '';
  const { baseURL } = await modelEndpoint(t, path => {
    if (path !== '/v1/models') return htmlPage;
    providers.set(provider, {
      ...providers.get(provider),
      displayName: 'ConcurrentName',
      hiddenModels: '["hidden-model"]',
      reasoningEnabled: true,
      concurrencyLimit: 2,
      requestIntervalMs: 50,
    });
    return catalogResponse;
  });
  endpointBase = baseURL;
  providers.set(provider, {
    ...record(provider),
    key: null,
    baseURL,
    displayName: 'Original',
    hiddenModels: '[]',
    reasoningEnabled: false,
    reasoningEffort: null,
    concurrencyLimit: null,
    requestIntervalMs: null,
  });
  const conflict = await request('PUT', '/api-keys/' + provider, {
    baseURL,
    refreshModels: true,
    displayName: 'Submitted',
    hiddenModels: [],
  }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  const stored = providers.get(provider);
  assert.equal(stored.displayName, 'ConcurrentName');
  assert.equal(stored.hiddenModels, '["hidden-model"]');
  assert.equal(stored.reasoningEnabled, true);
  assert.equal(stored.concurrencyLimit, 2);
  assert.equal(stored.requestIntervalMs, 50);
  assert.equal(stored.baseURL, baseURL);
  assert.equal(probe.mock.callCount(), 0);
});

test('provider address: PUT persists request protocol only when the guarded write succeeds', async t => {
  const probe = t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const provider = 'custom_protocol_persist_atomic';
  const baseURL = 'https://writer.invalid/v1';
  providers.set(provider, {
    ...record(provider), key: null, baseURL, displayName: 'Original', hiddenModels: '[]',
  });
  // anthropic skips /v1 retry, so drive the race through the refresh hook instead of a live endpoint.
  t.mock.method(catalog, 'refreshProviderModels', async () => {
    providers.set(provider, { ...providers.get(provider), displayName: 'Concurrent' });
    return { models: ['writing-model'], resolvedBaseURL: baseURL };
  });
  const conflict = await request('PUT', '/api-keys/' + provider, {
    baseURL,
    refreshModels: true,
    displayName: 'Submitted',
    requestProtocol: 'anthropic',
  }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  assert.equal(providers.get(provider).displayName, 'Concurrent');
  assert.equal(rows.has('provider.requestProtocol.' + provider), false);
  assert.equal(probe.mock.callCount(), 0);
});

test('provider address: PUT persists request protocol atomically with provider fields', async t => {
  t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const provider = 'custom_protocol_persist_ok';
  providers.set(provider, {
    ...record(provider), key: null, displayName: 'Original', hiddenModels: '[]',
  });
  const result = await request('PUT', '/api-keys/' + provider, {
    displayName: 'Updated',
    requestProtocol: 'anthropic',
  });
  assert.match(result.uiMessage.key, /:modelManagement.saved$/);
  assert.equal(providers.get(provider).displayName, 'Updated');
  assert.equal(rows.get('provider.requestProtocol.' + provider), 'anthropic');
});

test('provider address: protocol change after the in-transaction read still conflicts before commit', async t => {
  t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const provider = 'custom_protocol_recheck';
  providers.set(provider, {
    ...record(provider), key: null, displayName: 'Original', hiddenModels: '[]',
  });
  let protocolReads = 0;
  const originalFindUnique = prisma.appSetting.findUnique;
  prisma.appSetting.findUnique = async (args) => {
    const result = await originalFindUnique.call(prisma.appSetting, args);
    if (args?.where?.key === 'provider.requestProtocol.' + provider) {
      protocolReads += 1;
      if (protocolReads >= 2) return { key: args.where.key, value: 'anthropic' };
    }
    return result;
  };
  t.after(() => { prisma.appSetting.findUnique = originalFindUnique; });
  const conflict = await request('PUT', '/api-keys/' + provider, {
    displayName: 'Submitted',
  }, 409);
  assert.equal(conflict.uiMessage.key, 'serviceErrors:modelConfigVersionConflict');
  assert.ok(protocolReads >= 2);
});
