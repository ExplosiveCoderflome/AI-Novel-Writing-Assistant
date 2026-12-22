export {
  hashChapterContent,
  ChapterContentPersistenceError,
  ChapterContentVersionConflictError,
  isChapterContentPersistenceFailure,
  isChapterContentVersionConflict,
  ChapterLifecycleService,
  chapterLifecycleService,
  type ChapterProseBaseline,
  type SaveWorkingContentInput,
  type MarkChapterStatusOptions,
} from "./ChapterLifecycleService";
export {
  CHAPTER_STREAM_SUPERSEDED_CODE,
  createSupersededGenerationError,
  createAbortedGenerationError,
  isSupersededGenerationError,
  isExecutionOwnershipError,
  ChapterGenerationAttemptGuard,
  chapterGenerationAttemptGuard,
  type ChapterGenerationAttemptHandle,
  type SerializedWriteOptions,
} from "./ChapterGenerationAttemptGuard";
