const test = require('node:test'), assert = require('node:assert/strict');
const {
  BUILTIN_KERNEL_MODEL_WINDOWS,
  resolveKernelModelWindows,
  kernelModelWindowMissingMessage,
  createKernelModelWindowReader,
} = require('../../dist/app/director/productionKernel/prompts/modelWindows');

test('builtin defaults cover common providers so desktop users need no env var', async () => {
  assert.ok(Array.isArray(BUILTIN_KERNEL_MODEL_WINDOWS) && BUILTIN_KERNEL_MODEL_WINDOWS.length > 20);
  const reader = createKernelModelWindowReader(resolveKernelModelWindows([]));
  assert.equal(await reader('deepseek', 'deepseek-flash'), 128000);
  assert.equal(await reader('openai', 'text-embedding-3-small'), 8191);
  assert.equal(await reader('unknown-provider', 'unknown-model'), null);
});

test('user configuration overrides builtin default, duplicates still rejected', async () => {
  const reader = createKernelModelWindowReader(resolveKernelModelWindows([
    { provider: 'deepseek', model: 'deepseek-flash', contextWindow: 1000000 },
  ]));
  assert.equal(await reader('deepseek', 'deepseek-flash'), 1000000);
  assert.throws(() => resolveKernelModelWindows([
    { provider: 'deepseek', model: 'deepseek-flash', contextWindow: 1 },
    { provider: 'deepseek', model: 'deepseek-flash', contextWindow: 2 },
  ]), /重复/);
});

test('missing window message guides the user to the env var format', () => {
  const message = kernelModelWindowMissingMessage('custom', 'my-model');
  assert.match(message, /custom\/my-model/);
  assert.match(message, /PRODUCTION_KERNEL_MODEL_WINDOWS/);
  assert.match(message, /"provider":"custom"/);
  assert.match(message, /"model":"my-model"/);
});
