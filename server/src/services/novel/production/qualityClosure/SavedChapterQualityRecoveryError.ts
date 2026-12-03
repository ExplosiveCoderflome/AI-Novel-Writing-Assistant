export class SavedChapterQualityRecoveryError extends Error {
  constructor(message: string, readonly issueCode: "runtime.data_integrity" | "quality.replan_required" = "runtime.data_integrity") {
    super(message);
  }
}
