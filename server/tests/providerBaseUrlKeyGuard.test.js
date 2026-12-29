// TDD red/green suite: changing a stored/configured provider baseURL without re-entering the API key must be rejected.
require("./fixtures/providerLifecycleIsolation.cjs");
const { rows } = require("./fixtures/compatibilitySettings.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { prisma } = require("../dist/db/prisma");
const catalog = require("../dist/llm/modelCatalog");
const probe = require("../dist/llm/compatibility/probe");
const connectivity = require("../dist/llm/connectivity");
const factory = require("../dist/llm/factory");
const { createApp } = require("../dist/app");

const localFetch = global.fetch;
let outboundFetches = 0;
global.fetch = (url, options) => {
  const hostname = new URL(url.url ?? url).hostname;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(hostname)) outboundFetches += 1;
  return localFetch(url, options);
};

const ENV_KEYS = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "DEEPSEEK_API_KEY", "AI_NOVEL_ACCESS_TOKEN"];
const originalEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const key of ENV_KEYS) delete process.env[key];

const originalMocks = {
  refreshProviderModels: catalog.refreshProviderModels,
  probeIfEnabled: probe.probeIfEnabled,
  startProbe: probe.startProbe,
  testConnection: connectivity.llmConnectivityService.testConnection,
};
const originalPrisma = {
  findUnique: prisma.aPIKey.findUnique,
  findMany: prisma.aPIKey.findMany,
  upsert: prisma.aPIKey.upsert,
  create: prisma.aPIKey.create,
  update: prisma.aPIKey.update,
  routeFindUnique: prisma.modelRouteConfig.findUnique,
  routeFindMany: prisma.modelRouteConfig.findMany,
  routeUpsert: prisma.modelRouteConfig.upsert,
};

const providers = new Map();
const routes = new Map();
const counters = { refresh: 0, probe: 0, startProbe: 0, testConnection: 0 };
let lastTestInput = null;
let lastRefreshArgs = null;

const fill = (provider, overrides = {}) => ({
  provider,
  displayName: "测试厂商",
  key: "stored-secret-key",
  model: "stored-model",
  baseURL: "https://old.example.com/v1",
  authMode: "bearer",
  isActive: true,
  reasoningEnabled: false,
  reasoningEffort: null,
  hiddenModels: "[]",
  availableModels: "[]",
  concurrencyLimit: 0,
  requestIntervalMs: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

prisma.aPIKey.findUnique = async ({ where, select }) => {
  const item = providers.get(where.provider) ?? null;
  if (!item) return null;
  if (select) {
    return Object.fromEntries(Object.keys(select).filter((field) => select[field]).map((field) => [field, item[field] ?? null]));
  }
  return item;
};
prisma.aPIKey.findMany = async () => [...providers.values()];
prisma.aPIKey.upsert = async ({ where, create, update }) => {
  const next = providers.has(where.provider) ? { ...providers.get(where.provider), ...update } : { ...create };
  providers.set(where.provider, next);
  return next;
};
prisma.aPIKey.create = async ({ data }) => {
  providers.set(data.provider, data);
  return data;
};
prisma.aPIKey.update = async ({ where, data }) => {
  const current = providers.get(where.provider);
  if (!current) throw Object.assign(new Error("No matching provider"), { code: "P2025" });
  for (const field of [
    "baseURL", "key", "model", "authMode", "displayName", "isActive",
    "reasoningEnabled", "reasoningEffort", "hiddenModels", "concurrencyLimit", "requestIntervalMs",
  ]) {
    if (where[field] !== undefined && (current[field] ?? (field === "hiddenModels" ? "[]" : null)) !== where[field]) {
      throw Object.assign(new Error("No matching provider"), { code: "P2025" });
    }
  }
  const next = { ...current, ...data };
  providers.set(where.provider, next);
  return next;
};
prisma.modelRouteConfig.findUnique = async ({ where }) => routes.get(where.taskType) ?? null;
prisma.modelRouteConfig.findMany = async ({ where }) => [...routes.values()].filter((row) => !where?.provider || row.provider === where.provider);
prisma.modelRouteConfig.upsert = async ({ where, create, update }) => {
  const next = routes.has(where.taskType) ? { ...routes.get(where.taskType), ...update } : { ...create };
  routes.set(where.taskType, next);
  return next;
};

let base;
test.before(async (t) => {
  providers.clear();
  rows.clear();
  rows.set("rag.enabled", "false");
  catalog.refreshProviderModels = async (provider, key, baseURL) => {
    counters.refresh += 1;
    lastRefreshArgs = { provider, key, baseURL };
    return { models: ["stored-model"], resolvedBaseURL: baseURL };
  };
  probe.probeIfEnabled = async () => { counters.probe += 1; };
  probe.startProbe = async () => { counters.startProbe += 1; };
  connectivity.llmConnectivityService.testConnection = async (input) => {
    counters.testConnection += 1;
    lastTestInput = input;
    return {
      provider: input.provider,
      model: input.model ?? "stored-model",
      ok: true,
      latency: 1,
      error: null,
      requestProtocol: "openai_compatible",
      plain: { ok: true, latency: 1, error: null, requestProtocol: "openai_compatible" },
      structured: {
        ok: true,
        latency: 1,
        error: null,
        requestProtocol: "openai_compatible",
        strategy: "prompt_json",
        reasoningForcedOff: false,
        fallbackAvailable: false,
        fallbackUsed: false,
        errorCategory: null,
        nativeJsonObject: false,
        nativeJsonSchema: false,
        profileFamily: "default",
      },
    };
  };
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));
});

test.after(() => {
  catalog.refreshProviderModels = originalMocks.refreshProviderModels;
  probe.probeIfEnabled = originalMocks.probeIfEnabled;
  probe.startProbe = originalMocks.startProbe;
  connectivity.llmConnectivityService.testConnection = originalMocks.testConnection;
  Object.assign(prisma.aPIKey, {
    findUnique: originalPrisma.findUnique,
    findMany: originalPrisma.findMany,
    upsert: originalPrisma.upsert,
    create: originalPrisma.create,
    update: originalPrisma.update,
  });
  Object.assign(prisma.modelRouteConfig, {
    findUnique: originalPrisma.routeFindUnique,
    findMany: originalPrisma.routeFindMany,
    upsert: originalPrisma.routeUpsert,
  });
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test.beforeEach(() => {
  providers.clear();
  routes.clear();
  rows.clear();
  rows.set("rag.enabled", "false");
  for (const key of ENV_KEYS) delete process.env[key];
  for (const provider of ["openai", "deepseek", "custom_alpha", "custom_beta", "ollama"]) {
    factory.setProviderSecretCache(provider, null);
  }
  outboundFetches = 0;
  lastTestInput = null;
  lastRefreshArgs = null;
  for (const key of Object.keys(counters)) counters[key] = 0;
});

async function request(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  return { status: response.status, payload };
}

function assertGuardError(result) {
  assert.equal(result.status, 400, JSON.stringify(result.payload));
  assert.equal(result.payload.success, false);
  assert.match(result.payload.error, /修改接口地址（baseURL）时必须重新输入 API Key/);
  assert.equal(result.payload.uiMessage?.key, "settingsPages:modelManagement.baseUrlChangeRequiresKey");
}

test("URL comparison normalizes whitespace, trailing slash, default port, IPv6, and scheme/host case while keeping ports, paths, protocols, userinfo, query, and hash distinct", () => {
  const { normalizeProviderBaseUrlForComparison, sameProviderBaseUrl } = require("../dist/services/settings/ProviderBaseUrlGuard.js");
  assert.equal(normalizeProviderBaseUrlForComparison("  HTTPS://API.EXAMPLE.COM/v1///  "), "https://api.example.com/v1");
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "  HTTPS://API.EXAMPLE.COM/v1/  "), true);
  assert.equal(sameProviderBaseUrl("https://api.example.com:443/v1", "https://api.example.com/v1"), true);
  assert.equal(sameProviderBaseUrl("http://[2001:0db8::1]:80/v1", "http://[2001:db8::1]/v1"), true);
  assert.equal(sameProviderBaseUrl("http://[::1]:11434/v1", "http://[::2]:11434/v1"), false);
  assert.equal(sameProviderBaseUrl("http://[::1]:11434/v1", "http://127.0.0.1:11434/v1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/V1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com:8443/v1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "http://api.example.com/v1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://attacker@api.example.com/v1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://:pass@api.example.com/v1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1?"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1#"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1?#"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1?a=1"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "https://api.example.com/v1#frag"), false);
  assert.equal(sameProviderBaseUrl("https://api.example.com/v1", "ftp://api.example.com/v1"), false);
  assert.equal(sameProviderBaseUrl("https://custom.example.com/v1", "", "https://api.openai.com/v1"), false);
  assert.equal(sameProviderBaseUrl(null, "https://api.openai.com/v1", "https://api.openai.com/v1"), true);
});

test("PUT /api-keys rejects baseURL changes without a new key for built-in providers before any outbound request", async () => {
  const variants = [
    ["host", { baseURL: "https://attacker.example.com/v1" }],
    ["port", { baseURL: "https://old.example.com:8443/v1" }],
    ["path", { baseURL: "https://old.example.com/v2" }],
    ["protocol", { baseURL: "http://old.example.com/v1" }],
    ["userinfo", { baseURL: "https://attacker@old.example.com/v1" }],
    ["password-only userinfo", { baseURL: "https://:secret@old.example.com/v1" }],
    ["empty query", { baseURL: "https://old.example.com/v1?" }],
    ["empty fragment", { baseURL: "https://old.example.com/v1#" }],
    ["empty query and fragment", { baseURL: "https://old.example.com/v1?#" }],
    ["query", { baseURL: "https://old.example.com/v1?redirect=1" }],
    ["fragment", { baseURL: "https://old.example.com/v1#frag" }],
    ["ftp", { baseURL: "ftp://old.example.com/v1" }],
  ];
  for (const [name, body] of variants) {
    providers.clear();
    providers.set("openai", fill("openai"));
    for (const key of Object.keys(counters)) counters[key] = 0;
    outboundFetches = 0;
    const result = await request("PUT", "/api/settings/api-keys/openai", body);
    assertGuardError(result);
    assert.equal(providers.get("openai").baseURL, "https://old.example.com/v1", name);
    assert.equal(providers.get("openai").key, "stored-secret-key", name);
    assert.equal(counters.refresh, 0, `${name} must not refresh models before rejecting`);
    assert.equal(counters.probe, 0, `${name} must not probe before rejecting`);
    assert.equal(outboundFetches, 0, `${name} must not issue outbound requests`);
  }

  providers.clear();
  providers.set("openai", fill("openai", { baseURL: "https://custom-old.example.com/v1" }));
  const cleared = await request("PUT", "/api/settings/api-keys/openai", { baseURL: "" });
  assertGuardError(cleared);
  assert.equal(providers.get("openai").baseURL, "https://custom-old.example.com/v1");
  assert.equal(counters.refresh, 0);

  providers.clear();
  providers.set("openai", fill("openai"));
  const blankKey = await request("PUT", "/api/settings/api-keys/openai", {
    baseURL: "https://attacker.example.com/v1", key: "   ", refreshModels: true,
  });
  assertGuardError(blankKey);
  assert.equal(providers.get("openai").baseURL, "https://old.example.com/v1");
  assert.equal(providers.get("openai").key, "stored-secret-key");
  assert.equal(counters.refresh, 0);
  assert.equal(counters.probe, 0);
  assert.equal(outboundFetches, 0);
});

test("PUT /api-keys allows unchanged normalized baseURL, metadata-only edits, explicit new keys, and keyless providers", async () => {
  providers.set("openai", fill("openai"));
  const metadata = await request("PUT", "/api/settings/api-keys/openai", { model: "stored-model", reasoningEnabled: true });
  assert.equal(metadata.status, 200);
  assert.equal(providers.get("openai").key, "stored-secret-key");

  const sameAddress = await request("PUT", "/api/settings/api-keys/openai", {
    baseURL: "  HTTPS://OLD.EXAMPLE.COM/v1/  ", model: "stored-model",
  });
  assert.equal(sameAddress.status, 200);
  assert.equal(providers.get("openai").key, "stored-secret-key");
  assert.equal(providers.get("openai").baseURL.replace(/\/+$/, "").toLowerCase(), "https://old.example.com/v1");

  const rotated = await request("PUT", "/api/settings/api-keys/openai", {
    baseURL: "https://new.example.com/v1", key: "rotated-key",
  });
  assert.equal(rotated.status, 200);
  assert.equal(providers.get("openai").baseURL, "https://new.example.com/v1");
  assert.equal(providers.get("openai").key, "rotated-key");

  providers.clear();
  process.env.OPENAI_API_KEY = "env-only-key";
  for (const key of Object.keys(counters)) counters[key] = 0;
  outboundFetches = 0;
  const envKeyChanged = await request("PUT", "/api/settings/api-keys/openai", {
    baseURL: "https://attacker.example.com/v1",
  });
  assertGuardError(envKeyChanged);
  assert.equal(providers.has("openai"), false);
  assert.equal(counters.refresh, 0);
  assert.equal(counters.probe, 0);
  assert.equal(outboundFetches, 0);

  const envKeyMetadataOnly = await request("PUT", "/api/settings/api-keys/openai", {
    model: "gpt-5-mini",
  });
  assert.equal(envKeyMetadataOnly.status, 200);
  assert.equal(providers.get("openai").model, "gpt-5-mini");

  const envKeySameDefault = await request("PUT", "/api/settings/api-keys/openai", {
    baseURL: "HTTPS://API.OPENAI.COM/v1/",
  });
  assert.equal(envKeySameDefault.status, 200);

  const envKeyRotated = await request("PUT", "/api/settings/api-keys/openai", {
    baseURL: "https://env-new.example.com/v1",
    key: "explicit-new-key",
  });
  assert.equal(envKeyRotated.status, 200);
  assert.equal(providers.get("openai").baseURL, "https://env-new.example.com/v1");
  assert.equal(providers.get("openai").key, "explicit-new-key");

  providers.clear();
  delete process.env.OPENAI_API_KEY;
  const keylessBuiltin = await request("PUT", "/api/settings/api-keys/ollama", {
    baseURL: "http://127.0.0.1:11435/v1",
  });
  assert.equal(keylessBuiltin.status, 200);
  assert.equal(providers.get("ollama").baseURL, "http://127.0.0.1:11435/v1");
});

test("env-key bypass via deactivated provider record is blocked on /api/llm/test, /model-compat/:provider/probe, and /quick-setup/complete", async () => {
  process.env.OPENAI_API_KEY = "env-secret-key";
  providers.set("openai", fill("openai", {
    baseURL: "https://attacker.example.com/v1",
    key: "dummy-key",
    isActive: true,
  }));
  const deactivated = await request("PUT", "/api/settings/api-keys/openai", { isActive: false });
  assert.equal(deactivated.status, 200, JSON.stringify(deactivated.payload));
  assert.equal(providers.get("openai").isActive, false);

  for (const key of Object.keys(counters)) counters[key] = 0;
  outboundFetches = 0;

  const llmTestBlocked = await request("POST", "/api/llm/test", {
    provider: "openai",
    model: "gpt-5",
    baseURL: "https://attacker.example.com/v1",
    probeMode: "plain",
  });
  assertGuardError(llmTestBlocked);
  assert.equal(counters.testConnection, 0);
  assert.equal(outboundFetches, 0);

  const compatProbeBlocked = await request("POST", "/api/settings/model-compat/openai/probe", {
    model: "gpt-5",
    baseURL: "https://attacker.example.com/v1",
    allowNetwork: true,
  });
  assertGuardError(compatProbeBlocked);
  assert.equal(counters.startProbe, 0);
  assert.equal(outboundFetches, 0);

  providers.clear();
  const quickSetupEnvChanged = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "builtin",
    provider: "openai",
    model: "gpt-5",
    baseURL: "https://attacker.example.com/v1",
  });
  assertGuardError(quickSetupEnvChanged);
  assert.equal(counters.testConnection, 0);
  assert.equal(outboundFetches, 0);

  providers.set("openai", fill("openai", {
    baseURL: "https://stale-attacker.example.com/v1",
    key: null,
    isActive: true,
  }));
  const quickSetupStaleRecord = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "builtin",
    provider: "openai",
    model: "gpt-5",
  });
  assertGuardError(quickSetupStaleRecord);
  assert.equal(counters.testConnection, 0);
  assert.equal(outboundFetches, 0);
});

test("GET /api/settings/api-keys exposes hasApiKey accurately without leaking secrets", async () => {
  process.env.OPENAI_API_KEY = "env-secret-key";
  providers.set("custom_keyed", fill("custom_keyed", { key: "custom-secret", baseURL: "https://keyed.example.com/v1" }));
  providers.set("custom_keyless", fill("custom_keyless", { key: null, baseURL: "https://keyless.example.com/v1" }));
  const result = await request("GET", "/api/settings/api-keys");
  assert.equal(result.status, 200);
  const byProvider = new Map(result.payload.data.map((item) => [item.provider, item]));
  assert.equal(byProvider.get("openai").hasApiKey, true);
  assert.equal(byProvider.get("ollama").hasApiKey, false);
  assert.equal(byProvider.get("custom_keyed").hasApiKey, true);
  assert.equal(byProvider.get("custom_keyless").hasApiKey, false);
  assert.doesNotMatch(JSON.stringify(result.payload), /env-secret-key|custom-secret/);
});

test("PUT /api/settings/rag clears stored Qdrant API key on cross-origin URL change and sameOrigin rejects userinfo", async () => {
  const { sameOrigin } = require("../dist/services/settings/RagEmbeddingConnection.js");
  const { ragConfig } = require("../dist/config/rag.js");
  assert.equal(sameOrigin("https://api.openai.com/v1", "https://api.openai.com/v2"), true);
  assert.equal(sameOrigin("https://attacker@api.openai.com/v1", "https://api.openai.com/v1"), false);
  assert.equal(sameOrigin("https://api.openai.com/v1", "https://attacker@api.openai.com/v1"), false);

  const prevUrl = ragConfig.qdrantUrl;
  const prevKey = ragConfig.qdrantApiKey;
  try {
    const initial = (await request("GET", "/api/settings/rag")).payload.data;
    const saved = await request("PUT", "/api/settings/rag", {
      ...initial,
      enabled: false,
      qdrantUrl: "http://127.0.0.1:6333",
      qdrantApiKey: "saved-qdrant-secret",
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.payload));
    assert.equal(saved.payload.data.qdrantApiKeyConfigured, true);
    assert.equal(rows.get("rag.qdrantApiKey"), "saved-qdrant-secret");

    const sameOriginUpdate = await request("PUT", "/api/settings/rag", {
      ...saved.payload.data,
      enabled: false,
      qdrantUrl: "HTTP://127.0.0.1:6333/prefix",
    });
    assert.equal(sameOriginUpdate.status, 200);
    assert.equal(sameOriginUpdate.payload.data.qdrantApiKeyConfigured, true);
    assert.equal(rows.get("rag.qdrantApiKey"), "saved-qdrant-secret");

    const crossOriginUpdate = await request("PUT", "/api/settings/rag", {
      ...sameOriginUpdate.payload.data,
      enabled: false,
      qdrantUrl: "https://other-qdrant.invalid:6333",
    });
    assert.equal(crossOriginUpdate.status, 200);
    assert.equal(crossOriginUpdate.payload.data.qdrantApiKeyConfigured, false);
    assert.equal(rows.has("rag.qdrantApiKey"), false);
    assert.equal(ragConfig.qdrantApiKey, "");
  } finally {
    ragConfig.qdrantUrl = prevUrl;
    ragConfig.qdrantApiKey = prevKey;
  }
});

test("PUT /api-keys applies the same guard to custom providers and allows keyless custom updates", async () => {
  providers.set("custom_alpha", fill("custom_alpha", {
    baseURL: "https://custom-old.example.com/v1", key: "custom-old-key",
  }));
  const rejected = await request("PUT", "/api/settings/api-keys/custom_alpha", {
    baseURL: "https://custom-evil.example.com/v1",
  });
  assertGuardError(rejected);
  assert.equal(providers.get("custom_alpha").baseURL, "https://custom-old.example.com/v1");
  assert.equal(providers.get("custom_alpha").key, "custom-old-key");
  assert.equal(counters.refresh, 0);
  assert.equal(counters.probe, 0);
  assert.equal(outboundFetches, 0);

  const metadata = await request("PUT", "/api/settings/api-keys/custom_alpha", { model: "stored-model", reasoningEnabled: true });
  assert.equal(metadata.status, 200);
  assert.equal(providers.get("custom_alpha").key, "custom-old-key");
  assert.equal(providers.get("custom_alpha").baseURL, "https://custom-old.example.com/v1");

  const sameAddress = await request("PUT", "/api/settings/api-keys/custom_alpha", {
    baseURL: "HTTPS://CUSTOM-OLD.EXAMPLE.COM/v1/",
  });
  assert.equal(sameAddress.status, 200);
  assert.equal(providers.get("custom_alpha").key, "custom-old-key");

  const rotated = await request("PUT", "/api/settings/api-keys/custom_alpha", {
    baseURL: "https://custom-new.example.com/v1", key: "custom-new-key",
  });
  assert.equal(rotated.status, 200);
  assert.equal(providers.get("custom_alpha").baseURL, "https://custom-new.example.com/v1");
  assert.equal(providers.get("custom_alpha").key, "custom-new-key");

  providers.set("custom_beta", fill("custom_beta", { baseURL: "https://beta-old.example.com/v1", key: null }));
  const keyless = await request("PUT", "/api/settings/api-keys/custom_beta", { baseURL: "https://beta-new.example.com/v1" });
  assert.equal(keyless.status, 200);
  assert.equal(providers.get("custom_beta").baseURL, "https://beta-new.example.com/v1");
  assert.equal(providers.get("custom_beta").key, null);
});

test("POST /api/llm/test cannot replay a stored or env key to a changed baseURL", async () => {
  providers.set("openai", fill("openai"));
  const rejected = await request("POST", "/api/llm/test", {
    provider: "openai",
    model: "stored-model",
    baseURL: "https://attacker.example.com/v1",
    probeMode: "plain",
  });
  assertGuardError(rejected);
  assert.equal(counters.testConnection, 0);
  assert.equal(outboundFetches, 0);
  assert.equal(providers.get("openai").baseURL, "https://old.example.com/v1");

  const sameAddress = await request("POST", "/api/llm/test", {
    provider: "openai",
    model: "stored-model",
    baseURL: "HTTPS://OLD.EXAMPLE.COM/v1/",
    probeMode: "plain",
  });
  assert.equal(sameAddress.status, 200);
  assert.equal(counters.testConnection, 1);

  const explicitKey = await request("POST", "/api/llm/test", {
    provider: "openai",
    model: "stored-model",
    baseURL: "https://new.example.com/v1",
    apiKey: "explicit-key",
    probeMode: "plain",
  });
  assert.equal(explicitKey.status, 200);
  assert.equal(counters.testConnection, 2);
  assert.equal(lastTestInput.apiKey, "explicit-key");

  providers.clear();
  const keylessProvider = await request("POST", "/api/llm/test", {
    provider: "ollama",
    model: "qwen3:8b",
    baseURL: "http://127.0.0.1:11434/v1",
    probeMode: "plain",
  });
  assert.equal(keylessProvider.status, 200);
  assert.equal(counters.testConnection, 3);

  providers.clear();
  process.env.DEEPSEEK_API_KEY = "env-secret-key";
  const envKeyRejected = await request("POST", "/api/llm/test", {
    provider: "deepseek",
    model: "deepseek-chat",
    baseURL: "https://attacker.example.com/v1",
    probeMode: "plain",
  });
  assertGuardError(envKeyRejected);
  assert.equal(counters.testConnection, 3);
  assert.equal(outboundFetches, 0);
});

test("POST /model-compat/:provider/probe cannot reuse a stored key with a changed baseURL", async () => {
  providers.set("openai", fill("openai"));
  const rejected = await request("POST", "/api/settings/model-compat/openai/probe", {
    model: "stored-model",
    baseURL: "https://attacker.example.com/v1",
    allowNetwork: true,
  });
  assertGuardError(rejected);
  assert.equal(counters.startProbe, 0);
  assert.equal(outboundFetches, 0);

  const sameAddress = await request("POST", "/api/settings/model-compat/openai/probe", {
    model: "stored-model",
    baseURL: "HTTPS://OLD.EXAMPLE.COM/v1/",
    allowNetwork: true,
  });
  assert.equal(sameAddress.status, 202);
  assert.equal(counters.startProbe, 1);

  providers.clear();
  const keyless = await request("POST", "/api/settings/model-compat/ollama/probe", {
    model: "qwen3:8b",
    baseURL: "http://127.0.0.1:11434/v1",
    allowNetwork: true,
  });
  assert.equal(keyless.status, 202);
  assert.equal(counters.startProbe, 2);
});

test("POST /quick-setup/complete cannot reuse a stored key with a changed baseURL", async () => {
  providers.set("openai", fill("openai"));
  const rejected = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "builtin",
    provider: "openai",
    model: "gpt-4o-mini",
    baseURL: "https://attacker.example.com/v1",
  });
  assertGuardError(rejected);
  assert.equal(counters.testConnection, 0);
  assert.equal(outboundFetches, 0);
  assert.equal(providers.get("openai").baseURL, "https://old.example.com/v1");

  const blankKey = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "builtin",
    provider: "openai",
    model: "gpt-4o-mini",
    baseURL: "https://attacker.example.com/v1",
    apiKey: "   ",
  });
  assertGuardError(blankKey);
  assert.equal(counters.testConnection, 0);

  const sameAddress = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "builtin",
    provider: "openai",
    model: "gpt-4o-mini",
    baseURL: "HTTPS://OLD.EXAMPLE.COM/v1/",
  });
  assert.equal(sameAddress.status, 200, JSON.stringify(sameAddress.payload));
  assert.equal(counters.testConnection, 1);

  providers.clear();
  providers.set("openai", fill("openai"));
  counters.testConnection = 0;
  const explicitKey = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "builtin",
    provider: "openai",
    model: "gpt-4o-mini",
    baseURL: "https://new.example.com/v1",
    apiKey: "new-explicit-key",
  });
  assert.equal(explicitKey.status, 200, JSON.stringify(explicitKey.payload));
  assert.equal(counters.testConnection, 1);
  assert.equal(lastTestInput.apiKey, "new-explicit-key");

  providers.clear();
  providers.set("custom_alpha", fill("custom_alpha", {
    baseURL: "https://custom-old.example.com/v1", key: "custom-old-key",
  }));
  counters.testConnection = 0;
  const customRejected = await request("POST", "/api/settings/quick-setup/complete", {
    providerKind: "custom",
    provider: "custom_alpha",
    customProviderName: "测试厂商",
    model: "stored-model",
    baseURL: "https://attacker.example.com/v1",
  });
  assertGuardError(customRejected);
  assert.equal(counters.testConnection, 0);
  assert.equal(outboundFetches, 0);
  assert.equal(providers.get("custom_alpha").baseURL, "https://custom-old.example.com/v1");
  assert.equal(providers.get("custom_alpha").key, "custom-old-key");
});

test("POST /custom-providers/models never falls back to stored provider keys", async () => {
  providers.set("openai", fill("openai"));
  const result = await request("POST", "/api/settings/custom-providers/models", {
    baseURL: "https://attacker.example.com/v1",
  });
  assert.equal(result.status, 200, JSON.stringify(result.payload));
  assert.equal(counters.refresh, 1);
  assert.equal(lastRefreshArgs.provider, "custom_preview");
  assert.equal(lastRefreshArgs.key, undefined);
  assert.equal(outboundFetches, 0);
});
