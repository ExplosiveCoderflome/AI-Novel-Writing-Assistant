"use strict";

// Deployment paths, bind addresses and secrets never belong to the mutable policy.
const maxima = Object.freeze({
  maxSpacesPerNetwork: 100000, maxRuntimesPerNetwork: 1000,
  maxBusinessBytes: 20 * 1024 * 1024, requestsPerMinute: 100000, concurrentRequests: 128,
  maxSandboxes: 100000, maxActiveRuntimes: 1000, maxConcurrentProvisions: 1000,
  idleMs: 365 * 86400000, sessionTtlMs: 365 * 86400000, maxCreatesPerIp: 100000,
  maxStorageBytes: Number.MAX_SAFE_INTEGER, maxSandboxBytes: Number.MAX_SAFE_INTEGER,
  minFreeBytes: Number.MAX_SAFE_INTEGER, maxModelConcurrency: 10000, maxModelQueue: 10000,
  maxVisitorRequests: Number.MAX_SAFE_INTEGER, maxGlobalRequests: Number.MAX_SAFE_INTEGER,
  maxVisitorTokens: Number.MAX_SAFE_INTEGER, maxGlobalTokens: Number.MAX_SAFE_INTEGER,
  maxOutputTokens: Number.MAX_SAFE_INTEGER,
  hostedVisitorDailyRequests: 100000,
  hostedVisitorDailyTokens: Number.MAX_SAFE_INTEGER,
  hostedNetworkDailyRequests: 100000,
  hostedNetworkDailyTokens: Number.MAX_SAFE_INTEGER,
  hostedHourlySharePercent: 100,
  hostedMaxOutputTokens: 32768,
});

const booleanKeys = new Set(["hostedTrialEnabled"]);

function validatePatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) return false;
  return Object.entries(patch).every(([key, value]) => {
    if (booleanKeys.has(key)) return typeof value === "boolean";
    return Object.hasOwn(maxima, key) && Number.isSafeInteger(value) &&
      value >= (key === "minFreeBytes" ? 0 : 1) && value <= maxima[key];
  });
}

function configuredPolicy(config) {
  const keys = [...Object.keys(maxima), ...booleanKeys];
  return Object.fromEntries(keys.filter((key) => config[key] !== undefined).map((key) => [key, config[key]]));
}

module.exports = { configuredPolicy, validatePatch };
