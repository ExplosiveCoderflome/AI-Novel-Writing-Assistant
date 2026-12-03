import type { ChapterWriteContext } from "../../chapterRuntime";

export interface ChapterContractPreview {
  chapterId: string;
  confirmed: boolean;
  needsSync: boolean;
  contractRevision?: string;
  taskSheetPresentation?: {originalText:string;text:string};
  chapterMission: ChapterWriteContext["chapterMission"];
  chapterBoundary: ChapterWriteContext["chapterBoundary"];
}
