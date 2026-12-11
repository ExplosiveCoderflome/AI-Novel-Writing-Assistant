const path = require('node:path');
const fs = require('node:fs');
const { parseHostedProviders } = require('./models/hostedPool.cjs');

const MiB = 1024 * 1024;
const DEFAULT_POLICY = Object.freeze({
  maxSandboxes: 100, maxActiveRuntimes: 4, maxConcurrentProvisions: 2,
  minFreeBytes: 512 * MiB, maxStorageBytes: 2048 * MiB, maxSandboxBytes: 128 * MiB,
  idleMs: 600000, sessionTtlMs: 86400000, creationWindowMs: 60000, maxCreatesPerIp: 5,
  maxSpacesPerNetwork: 8, maxRuntimesPerNetwork: 2,
  maxBusinessBytes: 2 * MiB, requestsPerMinute: 360, concurrentRequests: 16,
  maxModelConcurrency: 2, maxModelQueue: 16, maxVisitorRequests: 100, maxGlobalRequests: 1000,
  maxVisitorTokens: 2000000, maxGlobalTokens: 20000000, maxOutputTokens: 32768,
  hostedTrialEnabled: true,
  hostedVisitorDailyRequests: 25,
  hostedVisitorDailyTokens: 120000,
  hostedNetworkDailyRequests: 50,
  hostedNetworkDailyTokens: 240000,
  hostedHourlySharePercent: 20,
  hostedMaxOutputTokens: 4096,
});

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, '../..');
  const envFile = path.join(rootDir, 'demo/.env');
  if (env === process.env && fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const port = Number(env.DEMO_PORT || 3100);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('DEMO_PORT must be a valid port.');
  const host = env.DEMO_HOST || '127.0.0.1';
  let publicOrigin;
  if (env.DEMO_PUBLIC_ORIGIN) {
    const url = new URL(env.DEMO_PUBLIC_ORIGIN);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error('DEMO_PUBLIC_ORIGIN must be an HTTPS origin.');
    publicOrigin = url.origin;
  }
  const local = ['127.0.0.1', '::1', 'localhost'].includes(host);
  if (env.DEMO_TRUSTED_PROXY_IP && !require('node:net').isIP(env.DEMO_TRUSTED_PROXY_IP))
    throw new Error('DEMO_TRUSTED_PROXY_IP must be one exact proxy IP.');
  const hostedProviders = parseHostedProviders(env.DEMO_HOSTED_PROVIDERS_JSON);
  return {
    ...DEFAULT_POLICY,
    hostedTrialEnabled: env.DEMO_HOSTED_TRIAL_ENABLED === undefined
      ? DEFAULT_POLICY.hostedTrialEnabled
      : env.DEMO_HOSTED_TRIAL_ENABLED === 'true',
    hostedProviders,
    turnstileSiteKey: env.DEMO_TURNSTILE_SITE_KEY?.trim() || '',
    turnstileSecretKey: env.DEMO_TURNSTILE_SECRET_KEY?.trim() || '',
    rootDir, dataDir: path.resolve(env.DEMO_DATA_DIR || path.join(rootDir, 'demo/.state')),
    templatePath: path.resolve(env.DEMO_TEMPLATE_PATH || path.join(rootDir, 'demo/.build/template.sqlite')),
    templateManifestPath: path.resolve(env.DEMO_TEMPLATE_MANIFEST || path.join(rootDir, 'demo/.build/template.json')),
    clientDir: path.join(rootDir, 'client/dist'), serverEntry: path.join(rootDir, 'server/dist/app.js'),
    adminPagePath: path.join(rootDir, 'demo/public/admin.html'),
    host, port, publicOrigin, trustedProxy: env.DEMO_TRUSTED_PROXY_IP,
    cookieSecure: Boolean(publicOrigin) || (env.DEMO_COOKIE_SECURE === undefined ? !local : env.DEMO_COOKIE_SECURE === 'true'), adminToken: env.DEMO_ADMIN_TOKEN || '',
    devClientUrl: env.DEMO_DEV_CLIENT_URL || undefined,
    shutdownTimeoutMs: 15000, keyWaitMs: 30000, modelPollMs: 20000,
    modelTimeoutMs: 180000, maxRequestBytes: MiB, maxResponseBytes: 32 * MiB,
  };
}
module.exports = {loadConfig, DEFAULT_POLICY};
