import { queueRagDelete, queueRagUpsert } from "../novelCoreSupport";
import { ManualChapterService, type ManualChapterPorts } from "./application/ManualChapterService";
import { ManualChapterStore } from "./persistence/ManualChapterStore";

export function createManualChapterService(volumes: ManualChapterPorts["volumes"]) {
  return new ManualChapterService({ store: new ManualChapterStore(), volumes, queueRagDelete, queueRagUpsert });
}

export { syncChapterArtifacts, syncCharacterTimelineForChapter } from "./application/ChapterArtifactProjectionService";
