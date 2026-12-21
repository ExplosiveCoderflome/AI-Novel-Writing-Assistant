import type { Chapter } from "@prisma/client";
import type { ChapterInput } from "../../novelCoreShared";

export type ChapterLockInput = {
  locked: boolean;
  expectedUpdatedAt?: string;
  expectedContent?: string | null;
  expectedContentHash?: string | null;
};
type ChapterMirror = Pick<Chapter,
  "id" | "order" | "title" | "expectation" | "targetWordCount" | "conflictLevel" | "revealLevel" | "mustAvoid" | "taskSheet" | "sceneCards"
>;

/** Each write includes all durable work. Projections below run only after commit. */
export interface ManualChapterWrites {
  createChapter(novelId: string, input: ChapterInput): Promise<Chapter>;
  updateChapter(novelId: string, chapterId: string, input: Partial<ChapterInput>): Promise<Chapter>;
  deleteChapter(novelId: string, chapterId: string): Promise<void>;
  setChapterProvenance(novelId: string, chapterId: string, input: ChapterLockInput): Promise<Chapter>;
}

export interface ManualChapterPorts {
  store: ManualChapterWrites;
  volumes: { mirrorChapterIntoWorkspace(novelId: string, chapter: ChapterMirror): Promise<void> };
  queueRagUpsert(owner: "chapter", id: string): void;
  queueRagDelete(owner: "chapter" | "chapter_summary", id: string): void;
}

/** Manual editing has its own contract; it does not advance production state. */
export class ManualChapterService {
  constructor(private readonly ports: ManualChapterPorts) {}

  async createChapter(novelId: string, input: ChapterInput) {
    const chapter = await this.ports.store.createChapter(novelId, input);
    await this.synchronizeSavedChapter(chapter);
    return chapter;
  }

  async updateChapter(novelId: string, chapterId: string, input: Partial<ChapterInput>) {
    const chapter = await this.ports.store.updateChapter(novelId, chapterId, input);
    await this.synchronizeSavedChapter(chapter);
    return chapter;
  }

  async deleteChapter(novelId: string, chapterId: string) {
    await this.ports.store.deleteChapter(novelId, chapterId);
    this.ports.queueRagDelete("chapter", chapterId);
    this.ports.queueRagDelete("chapter_summary", chapterId);
  }

  async setChapterProvenance(novelId: string, chapterId: string, input: ChapterLockInput) {
    return this.ports.store.setChapterProvenance(novelId, chapterId, input);
  }

  private async synchronizeSavedChapter(chapter: Chapter) {
    await this.ports.volumes.mirrorChapterIntoWorkspace(chapter.novelId, {
      id: chapter.id,
      order: chapter.order,
      title: chapter.title,
      expectation: chapter.expectation,
      targetWordCount: chapter.targetWordCount,
      conflictLevel: chapter.conflictLevel,
      revealLevel: chapter.revealLevel,
      mustAvoid: chapter.mustAvoid,
      taskSheet: chapter.taskSheet,
      sceneCards: chapter.sceneCards,
    }).catch(() => null);
    this.ports.queueRagUpsert("chapter", chapter.id);
  }
}
