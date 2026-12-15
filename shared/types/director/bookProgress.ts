/** Book-wide saved prose coverage, independent of an opening task or batch completion. */
export interface NovelBookProgress {
  writtenChapters: number;
  /** Saved short-story prose, counted independently of revision task progress. */
  writtenWords?: number;
  shortStoryCompleted?: boolean;
  targetChapters: number | null;
  /** Latest chapter with saved non-empty prose (highest order in active manuscript/book). */
  latestWrittenChapterId?: string | null;
  latestWrittenChapterOrder?: number | null;
  director: {
    runId: string;
    status: "queued" | "running" | "waiting_gate" | "paused" | "completed" | "failed" | "cancelled";
    pauseKind?: "manual_recovery" | "replan" | "safety" | null;
    pauseReason?: string | null;
  } | null;
}

export interface NovelBookCompletion {
  status: "writing" | "needs_attention" | "completed";
  completedChapters: number;
  targetChapters: number;
  firstChapterId: string | null;
  finalReviewRoute?:string;
}
