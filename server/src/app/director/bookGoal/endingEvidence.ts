import type { PrismaClient } from "@prisma/client";
import { loadActiveWrittenChapterMeta } from "../workspace/batchStageSummary";

/** Bound prose reads independently of book size. Use the saved text, even before summary sync. */
export async function readEndingEvidence(db: PrismaClient, novelId: string, target: number | null, en: boolean) {
  const written = await loadActiveWrittenChapterMeta(novelId, db);
  if (!written.length) return "";
  const chapters = await db.chapter.findMany({
    where: { novelId, id: { in: written.slice(-3).map((row) => row.id) } },
    orderBy: { order: "asc" },
    select: { order: true, title: true, content: true },
  });
  const remaining = target ? Math.max(0, target - written.length) : null;
  return [
    en ? `Written chapters: ${written.length}. Remaining: ${remaining ?? "unknown"}.`
      : `已写 ${written.length} 章，预计剩余 ${remaining ?? "未定"} 章。`,
    en ? "Recent saved prose (excerpts only)" : "最近已写正文（仅摘录）",
    ...chapters.map((chapter) => {
      const text = chapter.content?.trim() ?? "";
      const excerpt = text.length > 1400 ? text.slice(0, 450) + " […] " + text.slice(-900) : text;
      return `#${chapter.order} ${chapter.title}\n${excerpt}`;
    }),
  ].join("\n");
}
