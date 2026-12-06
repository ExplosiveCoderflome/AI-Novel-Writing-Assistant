import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import type { OutlineBookMapping, OutlineBookPolicy, OutlineSyncableSourceChange } from "@ai-novel/shared/types/outlineOpenBook";

export function syncableOutlineSourceChanges(
  effective: OutlineDocument,
  source: OutlineDocument,
  mapping: OutlineBookMapping,
  policy: OutlineBookPolicy,
): OutlineSyncableSourceChange[] {
  const changes: OutlineSyncableSourceChange[] = [];
  function compare(nodeId: string, field: OutlineSyncableSourceChange["field"], before: string, after: string) {
    if (before === after) return;
    const rule = policy.rules.find((item) => item.nodeId === nodeId && item.field === field);
    if (rule && rule.mode !== "hard_constraint") changes.push({nodeId, field, before, after});
  }
  if (effective.story.nodeId === source.story.nodeId
    && (source.story.synopsis.trim() || effective.story.premise.trim())) {
    compare(effective.story.nodeId, "synopsis", effective.story.synopsis, source.story.synopsis);
  }
  for (const {nodeId} of mapping.volumes) {
    const before = effective.volumes.find((volume) => volume.nodeId === nodeId);
    const after = source.volumes.find((volume) => volume.nodeId === nodeId);
    if (before && after) compare(nodeId, "summary", before.summary, after.summary);
  }
  return changes;
}
