import type {
  BookEditChapterPlanField,
  BookEditCharacterField,
  BookEditContractField,
  BookEditVolumeField,
  BookEditWorldField,
  BookSteeringDirective,
} from "@ai-novel/shared/types/director/bookEditAgent";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import type { BookEditCrossStageContext } from "../executors/worldCrossStageContext";

export interface BookEditSnapshot {
  novelId: string;
  title: string;
  description: string;
  writingLanguage: WritingLanguage;
  estimatedChapterCount: number | null;
  activeVolumeVersionId?: string | null;
  bookContract: Record<BookEditContractField, string> | null;
  world: {
    id: string;
    name: string;
    source: "novel_world" | "library_world";
    fields: Record<BookEditWorldField, string>;
    forces: Array<{
      id: string;
      name: string;
      type: string;
      summary: string;
      baseOfPower: string;
      currentObjective: string;
      pressure: string;
      leader: string;
      narrativeRole: string;
    }>;
  } | null;
  directives: BookSteeringDirective[];
  characters: Array<{
    id: string;
    name: string;
    fields: Record<BookEditCharacterField, string>;
  }>;
  characterRelations?: Array<{
    id: string;
    sourceCharacterId: string;
    sourceCharacterName: string;
    targetCharacterId: string;
    targetCharacterName: string;
    surfaceRelation: string;
    hiddenTension: string;
    conflictSource: string;
    secretAsymmetry: string;
    dynamicLabel: string;
    nextTurnPoint: string;
  }>;
  volumes: Array<{
    id: string;
    order: number;
    title: string;
    fields: Record<BookEditVolumeField, string>;
  }>;
  chapterPlans: Array<{
    planId: string;
    volumeId: string;
    chapterOrder: number;
    hasWrittenProse: boolean;
    linkedChapterId: string | null;
    replacementFingerprint?: string;
    fields: Record<BookEditChapterPlanField, string>;
  }>;
  writtenChapters: Array<{
    chapterId: string;
    order: number;
    title: string;
    wordCount: number;
    proseFingerprint?: string;
  }>;
  payoffs?: Array<{
    id: string;
    title: string;
    summary: string;
    scopeType: "book" | "volume" | "chapter";
    currentStatus: "setup" | "hinted" | "pending_payoff" | "paid_off" | "failed" | "overdue";
    targetStartChapterOrder: number | null;
    targetEndChapterOrder: number | null;
    statusReason: string | null;
  }>;
  resources?: Array<{
    id: string;
    name: string;
    summary: string;
    resourceType: string;
    narrativeFunction: string;
    status: string;
    holderCharacterId: string | null;
    holderCharacterName: string | null;
    readerKnows: boolean;
    holderKnows: boolean;
  }>;
  hasOutlineBinding?: boolean;
  preservedChapterFields?: Record<string, string[]>;
  totalPayoffCount?: number;
  totalResourceCount?: number;
  crossStageContext?: BookEditCrossStageContext;
  unifiedHardForbiddenRules?: string[];
}
