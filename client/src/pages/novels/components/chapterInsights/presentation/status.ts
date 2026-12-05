import type { CharacterResourceStatus } from "@ai-novel/shared/types/characterResource";
import {i18n} from "@/i18n";

const resourceStatusKeys={
  available:"presentation.resourceAvailable",hidden:"presentation.resourceHidden",
  borrowed:"presentation.resourceBorrowed",transferred:"presentation.resourceTransferred",
  lost:"presentation.resourceLost",consumed:"presentation.resourceConsumed",
  damaged:"presentation.resourceDamaged",destroyed:"presentation.resourceDestroyed",
  stale:"presentation.resourceStale",
} as const satisfies Record<CharacterResourceStatus,string>;

export function resourceStatusLabel(status:string):string {
  return Object.hasOwn(resourceStatusKeys,status)
    ? i18n.t(resourceStatusKeys[status as CharacterResourceStatus],{ns:"novelChapterInsights"})
    : status;
}

export function foreshadowStatusLabel(status:string):string {
  if(status==="tracked")return i18n.t("presentation.foreshadowTracked",{ns:"novelChapterInsights"});
  if(status==="unknown")return i18n.t("presentation.unknownStatus",{ns:"novelChapterInsights"});
  return status;
}
