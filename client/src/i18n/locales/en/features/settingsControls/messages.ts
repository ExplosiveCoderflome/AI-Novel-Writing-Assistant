export default {
  "manuscriptReviewMaxRetries": "Max manuscript review retries",
  "onRetriesExhausted": "When retries are exhausted",
  "skipReviewAndContinue": "Skip review and continue",
  "pauseForManualHandling": "Pause for manual handling",
  "manuscriptReviewRetryHelp": "Set 0–{{MAX_CHAPTER_REVIEW_RETRIES}} retries, excluding the initial manuscript review and the first recheck after revisions. Retries are shared across manuscript review corrections for the same chapter; set to 0 to disable automatic retries. Skipping keeps the usable manuscript and marks the review as incomplete; pausing lets you resume from the novel workspace. Processing stops if the manuscript is unavailable or saving fails.",
} as const;
