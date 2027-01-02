import { z } from "zod";
import { computeChapterContentDigest } from "@ai-novel/shared/utils/chapterContentDigest";
import type { ReviewIssue } from "@ai-novel/shared/types/novel";
import type { ReviewSource } from "./focusedReviewRevision";

const issue = z.object({
  category: z.enum(["coherence", "repetition", "pacing", "voice", "engagement", "logic"]),
  severity: z.enum(["low", "medium", "high", "critical"]),
  evidence: z.string(), evidenceQuote: z.string().nullish(), fixSuggestion: z.string(),
});
const score = z.object({
  coherence: z.number(), repetition: z.number(), pacing: z.number(),
  voice: z.number(), engagement: z.number(), overall: z.number(),
});
const disposition = z.enum(["pending", "deferred", "kept", "accepted"]);
export type Disposition = z.infer<typeof disposition>;
const recordSchema = z.object({
  novelId: z.string(), chapterId: z.string(),
  instruction: z.string().max(800),
  report: z.object({
    request: z.string(), updatedAt: z.string(), digest: z.string(), score,
    issues: z.array(issue),
  }).nullable(),
  progress: z.array(z.object({ status: disposition, note: z.string().optional() })),
  current: z.number().int().nonnegative().nullable(),
}).refine((item) => item.progress.length === (item.report?.issues.length ?? 0)
  && (item.current === null || item.current < item.progress.length));

export type NotebookRecord = z.infer<typeof recordSchema>;
export type NotebookWarning = "changed" | "unavailable" | "invalid";
export interface NotebookSnapshot {
  record: NotebookRecord;
  warning: NotebookWarning | null;
  saved: boolean;
}

export function uniqueReviewIssues(issues: ReviewIssue[]) {
  const seen = new Set<string>();
  return issues.filter((item) => {
    const key = JSON.stringify([item.category, item.evidenceQuote, item.evidence, item.fixSuggestion]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function reportMatchesDraft(record: NotebookRecord, source: ReviewSource) {
  return record.novelId === source.novelId && record.chapterId === source.chapterId
    && record.report?.updatedAt === source.updatedAt
    && record.report.digest === computeChapterContentDigest(source.contentSnapshot);
}

export function createReviewNotebook(key: string, novelId: string, chapterId: string,
  storage = () => window.localStorage as Pick<Storage, "getItem" | "setItem">,
) {
  const empty: NotebookRecord = { novelId, chapterId, instruction: "", report: null, progress: [], current: null };
  let cursor: string | null = null;
  function load(): NotebookSnapshot {
    try {
      cursor = chapterId ? storage().getItem(key) : null;
    } catch {
      return { record: empty, warning: "unavailable", saved: false };
    }
    if (cursor === null) return { record: empty, warning: null, saved: false };
    try {
      const record = recordSchema.parse(JSON.parse(cursor));
      if (record.novelId === novelId && record.chapterId === chapterId) {
        return { record, warning: null, saved: true };
      }
    } catch {
      return { record: empty, warning: "invalid", saved: false };
    }
    return { record: empty, warning: "invalid", saved: false };
  }

  let snapshot = load();
  const listeners = new Set<() => void>();
  function publish(next: NotebookSnapshot) {
    snapshot = next;
    listeners.forEach((notify) => notify());
  }
  function update(patch: Partial<Pick<NotebookRecord, "instruction" | "report" | "progress" | "current">>) {
    const record = { ...snapshot.record, ...patch };
    let warning = snapshot.warning;
    if (warning !== "changed" && warning !== "invalid" && chapterId) {
      try {
        const local = storage();
        if (local.getItem(key) !== cursor) {
          warning = "changed";
        } else {
          const serialized = JSON.stringify(record);
          local.setItem(key, serialized);
          cursor = serialized;
          warning = null;
        }
      } catch {
        warning = "unavailable";
      }
    }
    publish({ record, warning, saved: !warning && Boolean(chapterId) });
  }
  function watch(event: StorageEvent) {
    if ((event.key === null || event.key === key) && event.newValue !== cursor) {
      publish({ ...snapshot, warning: "changed", saved: false });
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) window.addEventListener("storage", watch);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) window.removeEventListener("storage", watch);
      };
    },
    update,
    mark(index: number, patch: Partial<NotebookRecord["progress"][number]> = {}) {
      if (!snapshot.record.progress[index]) return;
      const progress = snapshot.record.progress.slice();
      progress[index] = { ...progress[index], ...patch };
      update({ current: index, progress });
    },
  };
}
