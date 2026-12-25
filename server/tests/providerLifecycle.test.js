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
    const next = { ...providers.get(where.provider), ...data };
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
  assert.deepEqual(providers.get(original.provider), { ...record('custom_provider'), isActive: false });
  assert.equal(rows.get('llm.currentSelection'), selection);
  assert.deepEqual(routes.get('writer'), route);
  assert.equal(routes.get('planner').provider, result.provider);
  t.mock.method(catalog, 'refreshProviderModels', async () => ['new-model']);
  t.mock.method(require('../dist/llm/compatibility/probe'), 'probeIfEnabled', async () => {});
  const created = await request('POST', '/custom-providers', { name: '中文厂商', model: input.model, baseURL: input.baseURL }, 201);
  assert.equal(created.data.provider, 'custom_provider_3');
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
  for (const body of [{ key: 'changed' }, { baseURL: 'https://new.invalid/v1' }, { refreshModels: true }]) {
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
