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
});

function validatePatch(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) return false;
  return Object.entries(patch).every(([key, value]) =>
    Object.hasOwn(maxima, key) && Number.isSafeInteger(value) &&
    value >= (key === "minFreeBytes" ? 0 : 1) && value <= maxima[key]);
}

function configuredPolicy(config) {
  return Object.fromEntries(Object.keys(maxima).filter(key => config[key] !== undefined).map(key => [key, config[key]]));
}

module.exports = { configuredPolicy, validatePatch };
