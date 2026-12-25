const test = require("node:test");
const assert = require("node:assert/strict");
const { NovelDirectorService } = require("../dist/services/novel/director/NovelDirectorService.js");
const { directorIssuePolicyService } = require("../dist/services/novel/director/issues");

test("V1 confirmation preserves an explicitly supplied novel issue policy", async () => {
  const original = directorIssuePolicyService.getGlobalPolicy;
  const globalPolicy = { maxAutomaticRetries: 1, issueActions: {} };
  const novelPolicy = { maxAutomaticRetries: 0, issueActions: {} };
  let captured;
  directorIssuePolicyService.getGlobalPolicy = async () => globalPolicy;
  const service = Object.create(NovelDirectorService.prototype);
  service.confirmRuntime = { confirmCandidate: async (input) => (captured = input) };
  try {
    await service.confirmCandidate({ issuePolicy: novelPolicy, issuePolicySource: "novel" });
    assert.deepEqual(captured.issuePolicy, novelPolicy);
    assert.equal(captured.issuePolicySource, "novel");
  } finally {
    directorIssuePolicyService.getGlobalPolicy = original;
  }
});

test("V1 confirmation falls back to global issue policy when no book policy was supplied", async () => {
  const original = directorIssuePolicyService.getGlobalPolicy;
  const globalPolicy = { maxAutomaticRetries: 1, issueActions: {} };
  let captured;
  directorIssuePolicyService.getGlobalPolicy = async () => globalPolicy;
  const service = Object.create(NovelDirectorService.prototype);
  service.confirmRuntime = { confirmCandidate: async (input) => (captured = input) };
  try {
    await service.confirmCandidate({});
    assert.deepEqual(captured.issuePolicy, globalPolicy);
    assert.equal(captured.issuePolicySource, "global");
  } finally {
    directorIssuePolicyService.getGlobalPolicy = original;
  }
});
