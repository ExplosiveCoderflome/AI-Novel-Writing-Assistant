// Run an isolated production UI and real API against a newly created SQLite fixture.
// No user database, model key, or external model endpoint is read or copied.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../../..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anw-i18n-browser-'));
const { initializeTemporarySqliteDatabase } = require(path.join(root, 'server/tests/testInfrastructure/tempSqliteDatabase.cjs'));
// Acceptance keeps its own session/request files; this script owns directory cleanup.
const database = initializeTemporarySqliteDatabase(directory, 'fixture.db', { autoCleanup: false });
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: database, AI_NOVEL_DATABASE_MODE: 'sqlite',
  AI_NOVEL_RUNTIME: 'desktop', AI_NOVEL_APP_DATA_DIR: directory,
  ALLOW_LAN: 'false', AI_NOVEL_ACCESS_TOKEN: '',
});
// Prevent inherited credentials from becoming available to the isolated service.
for (const key of Object.keys(process.env)) {
  if (/(?:API_KEY|APP_SECRET|AUTH_TOKEN)$/.test(key)) delete process.env[key];
}
const trace = [];
const dist = path.join(root, 'client/dist');
if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error('Build the client before starting live acceptance.');

async function main() {
  const { startServer } = require(path.join(root, 'server/dist/app.js'));
  const { prisma } = require(path.join(root, 'server/dist/db/prisma.js'));
  const backend = await startServer({ host: '127.0.0.1', port: 0, allowLan: false });
  const backendPort = backend.server.address().port;
  for (const [id, directorVersion] of [['i18n-live-novel', 'v2'], ['i18n-live-v1', 'v1']]) {
    await prisma.novel.create({ data: {
      id, directorVersion, title: `验收小说 ${directorVersion}：中文标题`,
      description: '合成验收资料，不是真实作品。', narrativeForm: 'long_novel',
      defaultChapterLength: 2000, chapters: { create: {
        id: `${id}-chapter`, title: '合成第一章', order: 1,
        content: '原始中文正文。English quotation: “Keep this unchanged.”\n\n第二段保留中文与标点。',
        generationState: 'drafted', chapterStatus: 'pending_review', authorProvenance: 'human_written',
      } }, characters: { create: { name: '验收角色林川', role: '主角', personality: '合成角色资料，保持原文。' } },
    } });
  }
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2' };
  const frontend = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/__i18n_test/evidence' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ database, trace })); return;
    }
    if (url.pathname.startsWith('/api/')) {
      const entry = { method: req.method, path: req.url, at: new Date().toISOString() };
      const hash = crypto.createHash('sha256');
      const proxy = http.request({ hostname: '127.0.0.1', port: backendPort, path: req.url, method: req.method, headers: req.headers }, response => {
        entry.status = response.statusCode;
        res.writeHead(response.statusCode, response.headers); response.pipe(res);
      });
      req.on('data', chunk => hash.update(chunk));
      req.on('end', () => { entry.bodyHash = hash.digest('hex'); trace.push(entry); });
      proxy.on('error', error => { entry.error = error.code; res.writeHead(502); res.end('Isolated test backend unavailable'); });
      req.pipe(proxy); return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    let candidate;
    try { candidate = path.resolve(dist, '.' + decodeURIComponent(url.pathname)); }
    catch { res.writeHead(400); res.end(); return; }
    if (candidate !== dist && !candidate.startsWith(dist + path.sep)) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) candidate = path.join(dist, 'index.html');
    res.writeHead(200, { 'content-type': mime[path.extname(candidate)] || 'application/octet-stream', 'cache-control': 'no-store' });
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(candidate).pipe(res);
  });
  await new Promise(resolve => frontend.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${frontend.address().port}`;
  fs.writeFileSync(path.join(directory, 'session.json'), JSON.stringify({ url, database, backendPort, pid: process.pid }, null, 2));
  console.log('I18N_ACCEPTANCE_READY', JSON.stringify({ url, database, directory }));
  let closing = false;
  async function close() {
    if (closing) return; closing = true;
    fs.writeFileSync(path.join(directory, 'requests.json'), JSON.stringify(trace, null, 2));
    frontend.closeAllConnections(); frontend.close();
    await backend.close(); await prisma.$disconnect(); process.exit(0);
  }
  process.on('SIGINT', close); process.on('SIGTERM', close);
  process.stdin.on('data', data => { if (String(data).trim() === 'stop') void close(); });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
