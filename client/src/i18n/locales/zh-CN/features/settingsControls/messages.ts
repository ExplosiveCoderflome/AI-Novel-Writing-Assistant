export default {
  "manuscriptReviewMaxRetries": "正文检查最大重试次数",
  "onRetriesExhausted": "次数耗尽后",
  "skipReviewAndContinue": "跳过检查并继续",
  "pauseForManualHandling": "暂停等待处理",
  "manuscriptReviewRetryHelp": "可设 0–{{MAX_CHAPTER_REVIEW_RETRIES}} 次，不含首次正文检查和修文后的首次复验。同一章的正文检查纠错共用次数；设为 0 时不自动重试。 跳过会保留可用正文并标记检查未完成；暂停后从小说工作台继续处理。正文不可用或保存失败时会停止。",
} as const;
