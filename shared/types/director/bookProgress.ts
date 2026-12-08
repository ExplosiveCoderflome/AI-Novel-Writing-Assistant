/** Book-wide saved prose coverage, independent of an opening task or batch completion. */
export interface NovelBookProgress {
  writtenChapters: number;
  /** Saved short-story prose, counted independently of revision task progress. */
  writtenWords?: number;
  shortStoryCompleted?: boolean;
  targetChapters: number | null;
  director: {
    runId: string;
    status: "queued" | "running" | "waiting_gate" | "paused" | "completed" | "failed" | "cancelled";
  } | null;
}

export interface NovelBookCompletion {
  status: "writing" | "needs_attention" | "completed";
  completedChapters: number;
  targetChapters: number;
  firstChapterId: string | null;
  finalReviewRoute?:string;
}
