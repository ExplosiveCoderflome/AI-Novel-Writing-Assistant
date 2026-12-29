// Preload for the provider regression suite: never initialize a database adapter.
const path = require.resolve('../../dist/db/prisma.js');
const prisma = {
  appSetting: {},
  knowledgeDocument: { findFirst: async () => null }, knowledgeChunk: { findFirst: async () => null }, ragIndexJob: { findFirst: async () => null },
  aPIKey: { findUnique: async () => null, findMany: async () => [] },
  modelRouteConfig: { findUnique: async () => null, findMany: async () => [] },
  llmInvocationUsageRecord: { create: async ({ data }) => data, updateMany: async () => ({ count: 1 }) },
  structuredInvocationDiagnostic: { create: async ({ data }) => data, update: async ({ data }) => data },
  $transaction: work => typeof work === 'function' ? work(prisma) : Promise.all(work),
};
require.cache[path] = { id: path, filename: path, loaded: true, exports: { prisma } };
require('./compatibilitySettings.cjs');
const localFetch = global.fetch;
global.fetch = (url, options) => {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url.url ?? url).hostname)) throw new Error('External fetch disabled');
  return localFetch(url, options);
};
