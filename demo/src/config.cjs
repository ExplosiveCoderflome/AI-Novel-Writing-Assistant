const path = require('node:path');
const fs = require('node:fs');

const MiB = 1024 * 1024;
const DEFAULT_POLICY = Object.freeze({
  maxSandboxes: 100, maxActiveRuntimes: 4, maxConcurrentProvisions: 2,
  minFreeBytes: 512 * MiB, maxStorageBytes: 2048 * MiB, maxSandboxBytes: 128 * MiB,
  idleMs: 600000, sessionTtlMs: 86400000, creationWindowMs: 60000, maxCreatesPerIp: 5,
  maxModelConcurrency: 2, maxModelQueue: 16, maxVisitorRequests: 100, maxGlobalRequests: 1000,
  maxVisitorTokens: 2000000, maxGlobalTokens: 20000000, maxOutputTokens: 32768,
});

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, '../..');
  const envFile = path.join(rootDir, 'demo/.env');
  if (env === process.env && fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const port = Number(env.DEMO_PORT || 3100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('DEMO_PORT must be a valid port.');
  const modelBaseURL = env.DEMO_MODEL_BASE_URL || 'https://api.openai.com/v1';
  const upstream = new URL(modelBaseURL);
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password || upstream.search || upstream.hash) {
    throw new Error('DEMO_MODEL_BASE_URL must be an HTTP(S) base URL without credentials or query parameters.');
  }
  return {
    ...DEFAULT_POLICY,
    rootDir, dataDir: path.resolve(env.DEMO_DATA_DIR || path.join(rootDir, 'demo/.state')),
    templatePath: path.resolve(env.DEMO_TEMPLATE_PATH || path.join(rootDir, 'demo/.build/template.sqlite')),
    templateManifestPath: path.resolve(env.DEMO_TEMPLATE_MANIFEST || path.join(rootDir, 'demo/.build/template.json')),
    clientDir: path.join(rootDir, 'client/dist'), serverEntry: path.join(rootDir, 'server/dist/app.js'),
    adminPagePath: path.join(rootDir, 'demo/public/admin.html'),
    host: env.DEMO_HOST || '127.0.0.1', port,
    cookieSecure: env.DEMO_COOKIE_SECURE === 'true', adminToken: env.DEMO_ADMIN_TOKEN || '',
    devClientUrl: env.DEMO_DEV_CLIENT_URL || undefined,
    modelBaseURL: modelBaseURL.replace(/\/+$/, ''), modelApiKey: env.DEMO_MODEL_API_KEY || '',
    modelContextWindow: Number(env.DEMO_MODEL_CONTEXT_WINDOW) || null,
    model: env.DEMO_MODEL || 'gpt-5-mini', shutdownTimeoutMs: 15000,
    modelTimeoutMs: 180000, maxRequestBytes: MiB, maxResponseBytes: 32 * MiB,
  };
}
module.exports = {loadConfig, DEFAULT_POLICY};
