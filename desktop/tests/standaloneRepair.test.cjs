const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const html = fs.readFileSync(path.join(__dirname, '../builder/repair.html'), 'utf8');
const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
const repo = 'ExplosiveCoderflome/AI-Novel-Writing-Assistant';
const name = 'Biz-Novel-Studio-1.1.0-setup-x64.exe';
const official = `https://github.com/${repo}/releases/download/v1.1.0/${name}`;
const asset = { name, browser_download_url: official, size: 3, state: 'uploaded', digest: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' };
const stable = { tag_name: 'v1.1.0', prerelease: false, draft: false, assets: [asset] };
async function open(releases) {
  const nodes = { version: { textContent: '1.0.9' } };
  const urls = [];
  vm.runInNewContext(script, {
    navigator: { language: 'zh-CN' }, document: { getElementById: key => nodes[key] ??= {} },
    crypto: webcrypto, AbortSignal,
    fetch: async url => { urls.push(url); return { ok: true, json: async () => releases.shift() }; },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(urls, [`https://api.github.com/repos/${repo}/releases/latest`]);
  return nodes;
}

test('standalone Windows recovery offers only newer, complete official setup downloads', async () => {
  assert.equal((await open([stable])).download.href, official);
  for (const item of [{ draft: true }, { prerelease: true }, { tag_name: 'v1.0.8' }, { tag_name: 'v1.0.9' },
    { assets: [{ ...asset, browser_download_url: 'https://example.org/file' }] }, { assets: [{ ...asset, digest: null }] }]) {
    assert.equal((await open([{ ...stable, ...item }])).download.hidden, true);
  }
});

test('standalone repair verifies selected bytes and rechecks withdrawal before advising installation', async () => {
  for (const [bytes, next, valid] of [['abc', stable, true], ['xyz', stable, false], ['abc', { ...stable, prerelease: true }, false]]) {
    const nodes = await open([stable, next]);
    nodes.file.files = [{ name, size: 3, arrayBuffer: async () => Buffer.from(bytes) }];
    await nodes.file.onchange();
    assert.match(nodes.result.textContent, valid ? /校验通过/ : /请勿安装/);
  }
});
