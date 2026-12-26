import test from "node:test";
import assert from "node:assert/strict";
import zhAgent from "../src/i18n/locales/zh-CN/features/agentConversation/messages.ts";
import enAgent from "../src/i18n/locales/en/features/agentConversation/messages.ts";
import zhErrors from "../src/i18n/locales/zh-CN/serviceErrors.ts";
import enErrors from "../src/i18n/locales/en/serviceErrors.ts";
import {
  ASSISTANT_ATTACHMENT_LIMITS,
  ASSISTANT_CONTEXT_SECTIONS_BY_KIND,
  createDefaultAssistantContextConfig,
} from "../../shared/dist/types/assistantEnhancements.js";

test("#508 agentConversation i18n keys stay 1:1 aligned between zh-CN and en", () => {
  const zhKeys = Object.keys(zhAgent).sort();
  const enKeys = Object.keys(enAgent).sort();
  assert.deepEqual(enKeys, zhKeys);

  // Every context section across all 3 assistants has both zh-CN and en labels
  for (const sections of Object.values(ASSISTANT_CONTEXT_SECTIONS_BY_KIND)) {
    for (const section of sections) {
      const key = `contextSection_${section}`;
      assert.equal(typeof zhAgent[key], "string", `missing zh-CN ${key}`);
      assert.equal(typeof enAgent[key], "string", `missing en ${key}`);
    }
  }
});

test("#508 assistant serviceErrors keys match between zh-CN and en", () => {
  const zhKeys = Object.keys(zhErrors).filter((key) => key.startsWith("assistant")).sort();
  const enKeys = Object.keys(enErrors).filter((key) => key.startsWith("assistant")).sort();
  assert.ok(zhKeys.length >= 16);
  assert.deepEqual(enKeys, zhKeys);
});

test("#508 default assistant context configs and attachment limits stay consistent", () => {
  for (const kind of ["book_opening", "book_edit", "outline_workbench"]) {
    const cfg = createDefaultAssistantContextConfig(kind);
    assert.equal(cfg.autoSummarize, true);
    assert.equal(cfg.maxHistoryTurns, 12);
    assert.deepEqual(cfg.includedSections, [...ASSISTANT_CONTEXT_SECTIONS_BY_KIND[kind]]);
  }
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentBytes > 0);
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxImageBytes > 0);
  assert.ok(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentChars <= ASSISTANT_ATTACHMENT_LIMITS.maxTotalDocumentChars);
});
