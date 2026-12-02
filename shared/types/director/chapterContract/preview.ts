import type { ChapterWriteContext } from "../../chapterRuntime";

export interface ChapterContractPreview {
  chapterId: string;
  confirmed: boolean;
  needsSync: boolean;
  chapterMission: ChapterWriteContext["chapterMission"];
  chapterBoundary: ChapterWriteContext["chapterBoundary"];
}
