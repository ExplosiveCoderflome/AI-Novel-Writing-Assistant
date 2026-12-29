import assert from "node:assert/strict";
import test from "node:test";
import {
  isAppearanceScanJobActiveStatus,
  isAppearanceScanJobNotFoundError,
  resolveAppearanceScanPresentation,
  shouldRetryAppearanceScanJobQuery,
} from "./appearanceScanState.ts";
import { resolveChapterSplitNotice } from "./chapterSplitState.ts";

test("appearanceScanState detects 404 vs transient errors and controls retries", () => {
  assert.equal(isAppearanceScanJobNotFoundError({ response: { status: 404 } }), true);
  assert.equal(isAppearanceScanJobNotFoundError({ status: 404 }), true);
  assert.equal(isAppearanceScanJobNotFoundError({ response: { status: 503 } }), false);
  assert.equal(isAppearanceScanJobNotFoundError(new Error("network error")), false);
  assert.equal(isAppearanceScanJobNotFoundError(null), false);

  // 404 must stop retrying immediately so activeScanJobId can be released cleanly.
  assert.equal(shouldRetryAppearanceScanJobQuery(0, { response: { status: 404 } }), false);
  // Transient errors retry up to 2 times without prematurely discarding the active job.
  assert.equal(shouldRetryAppearanceScanJobQuery(0, new Error("ECONNRESET")), true);
  assert.equal(shouldRetryAppearanceScanJobQuery(1, { response: { status: 502 } }), true);
  assert.equal(shouldRetryAppearanceScanJobQuery(2, { response: { status: 502 } }), false);
});

test("appearanceScanState maps all six persisted scan job statuses accurately", () => {
  assert.equal(isAppearanceScanJobActiveStatus("queued"), true);
  assert.equal(isAppearanceScanJobActiveStatus("running"), true);
  assert.equal(isAppearanceScanJobActiveStatus("succeeded"), false);
  assert.equal(isAppearanceScanJobActiveStatus("failed"), false);
  assert.equal(isAppearanceScanJobActiveStatus("cancelled"), false);
  assert.equal(isAppearanceScanJobActiveStatus("interrupted"), false);

  assert.deepEqual(resolveAppearanceScanPresentation({ status: "queued" }), {
    statusKey: "scanStatusQueued",
    tone: "neutral",
    cancelActionKey: "cancel",
    primaryActionKey: "scanToPercent",
  });
  assert.deepEqual(resolveAppearanceScanPresentation({ status: "running" }), {
    statusKey: "scanStatusRunning",
    tone: "neutral",
    cancelActionKey: "stopAppearanceScan",
    primaryActionKey: "scanToPercent",
  });
  assert.deepEqual(resolveAppearanceScanPresentation({ status: "succeeded" }), {
    statusKey: "scanStatusCompleted",
    tone: "neutral",
    cancelActionKey: null,
    primaryActionKey: "scanAgainToPercent",
  });
  assert.deepEqual(resolveAppearanceScanPresentation({ status: "failed" }), {
    statusKey: "scanStatusFailed",
    tone: "danger",
    cancelActionKey: null,
    primaryActionKey: "retryScanToPercent",
  });
  assert.deepEqual(resolveAppearanceScanPresentation({ status: "cancelled" }), {
    statusKey: "scanStatusCancelled",
    tone: "neutral",
    cancelActionKey: null,
    primaryActionKey: "rescanToPercent",
  });
  assert.deepEqual(resolveAppearanceScanPresentation({ status: "interrupted" }), {
    statusKey: "scanStatusInterrupted",
    tone: "warning",
    cancelActionKey: null,
    primaryActionKey: "rescanToPercent",
  });
  assert.equal(resolveAppearanceScanPresentation(null), null);
});

test("chapterSplitState resolves rule, AI, and explicit fallback notices", () => {
  const twoChapters = [{}, {}];
  const oneChapter = [{}];

  assert.deepEqual(
    resolveChapterSplitNotice({ splitter: "rule", chapters: twoChapters, coverage: "full" }),
    { tone: "neutral", messageKey: "chapterSplitDetectedByRule", values: { count: 2 } },
  );
  assert.deepEqual(
    resolveChapterSplitNotice({ splitter: "llm", chapters: twoChapters, coverage: "full" }),
    { tone: "neutral", messageKey: "chapterSplitDetectedByAi", values: { count: 2 } },
  );
  assert.deepEqual(
    resolveChapterSplitNotice({
      splitter: "single",
      chapters: oneChapter,
      fallbackReason: "content_too_long",
      coverage: "full",
    }),
    { tone: "warning", messageKey: "chapterSplitFallbackContentTooLong" },
  );
  assert.deepEqual(
    resolveChapterSplitNotice({
      splitter: "single",
      chapters: oneChapter,
      fallbackReason: "llm_unavailable",
      coverage: "full",
    }),
    { tone: "warning", messageKey: "chapterSplitFallbackLlmUnavailable" },
  );
  assert.deepEqual(
    resolveChapterSplitNotice({
      splitter: "single",
      chapters: oneChapter,
      fallbackReason: "llm_empty_or_invalid",
      coverage: "full",
    }),
    { tone: "warning", messageKey: "chapterSplitFallbackLlmUnavailable" },
  );
  assert.deepEqual(
    resolveChapterSplitNotice({
      splitter: "single",
      chapters: oneChapter,
      fallbackReason: "budget_exceeded",
      coverage: "full",
    }),
    { tone: "warning", messageKey: "chapterSplitFallbackLlmUnavailable" },
  );
  assert.deepEqual(
    resolveChapterSplitNotice({ splitter: "single", chapters: oneChapter, coverage: "full" }),
    { tone: "neutral", messageKey: "chapterSplitFallbackSingle" },
  );
  assert.equal(resolveChapterSplitNotice(null), null);
});
