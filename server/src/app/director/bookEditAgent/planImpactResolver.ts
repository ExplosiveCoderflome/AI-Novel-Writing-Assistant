import type {
  BookEditDependencyWarning,
  BookEditOperation,
  BookEditPlan,
  BookEditPreservedSummaryItem,
  BookEditRecommendedAction,
  BookEditScopeClass,
  BookEditStageScopeMode,
} from "@ai-novel/shared/types/director/bookEditAgent";
import type { BookEditCrossStageContext } from "./executors/worldCrossStageContext";

export interface RawOperationImpactMeta {
  clientOpKey?: string | null;
  scopeClass?: BookEditScopeClass | null;
  impactBasis?: string | null;
  dependsOn?: string[] | null;
  recommendedAction?: BookEditRecommendedAction | null;
  preservedItems?: string[] | null;
  stageRefs?: string[] | null;
}

export interface RawPreservedSummaryInput {
  scope: string;
  items: string[];
  basis?: string | null;
}

function cleanText(value: string | null | undefined, maxLen = 400): string | undefined {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return normalized.length <= maxLen ? normalized : `${normalized.slice(0, maxLen - 1)}…`;
}

function cleanList(values: readonly string[] | null | undefined, maxItems: number, maxLen: number): string[] | undefined {
  if (!Array.isArray(values) || values.length === 0) return undefined;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const item = cleanText(raw, maxLen);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    deduped.push(item);
    if (deduped.length >= maxItems) break;
  }
  return deduped.length > 0 ? deduped : undefined;
}

function defaultScopeClassForOperation(op: BookEditOperation): BookEditScopeClass {
  switch (op.targetType) {
    case "book_goal":
    case "book_roadmap":
    case "book_contract":
    case "world":
      return "book_boundary";
    default:
      // Conservative default: when the model omits scopeClass, treat as AI provisional suggestion
      // rather than falsely claiming author-explicit intent or opening-local scope.
      return "ai_provisional";
  }
}

export function attachOperationImpactMetadata(params: {
  operations: BookEditOperation[];
  rawMetaByOpId: ReadonlyMap<string, RawOperationImpactMeta>;
}): BookEditOperation[] {
  const { operations, rawMetaByOpId } = params;
  const keyToOpId = new Map<string, string>();
  const validOpIds = new Set(operations.map((op) => op.id));

  for (const op of operations) {
    keyToOpId.set(op.id, op.id);
    const meta = rawMetaByOpId.get(op.id);
    const clientKey = cleanText(meta?.clientOpKey, 80);
    if (clientKey && !keyToOpId.has(clientKey)) {
      keyToOpId.set(clientKey, op.id);
    }
  }

  // Resolve and sanitize dependsOn references while breaking any self/cyclic references deterministically.
  const resolvedDepsByOpId = new Map<string, string[]>();
  for (const op of operations) {
    const meta = rawMetaByOpId.get(op.id);
    const deps: string[] = [];
    const seen = new Set<string>();
    for (const rawDep of meta?.dependsOn ?? []) {
      const mapped = keyToOpId.get(String(rawDep).trim());
      if (!mapped || mapped === op.id || !validOpIds.has(mapped) || seen.has(mapped)) {
        continue;
      }
      seen.add(mapped);
      deps.push(mapped);
    }
    resolvedDepsByOpId.set(op.id, deps);
  }

  // Break cycles by keeping edges that do not create a cycle from already accepted edges.
  const acyclicDeps = new Map<string, string[]>();
  const reaches = (start: string, target: string): boolean => {
    const visited = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === target) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const next of acyclicDeps.get(cur) ?? []) {
        stack.push(next);
      }
    }
    return false;
  };
  const MAX_OPERATION_DEPENDS_ON = 10;
  for (const op of operations) {
    const kept: string[] = [];
    for (const dep of resolvedDepsByOpId.get(op.id) ?? []) {
      if (kept.length >= MAX_OPERATION_DEPENDS_ON) break;
      if (!reaches(dep, op.id)) {
        kept.push(dep);
      }
    }
    acyclicDeps.set(op.id, kept);
  }

  return operations.map((op) => {
    const meta = rawMetaByOpId.get(op.id);
    const scopeClass = meta?.scopeClass ?? op.scopeClass ?? defaultScopeClassForOperation(op);
    const recommendedAction = meta?.recommendedAction ?? op.recommendedAction ?? "apply";
    const impactBasis = cleanText(meta?.impactBasis ?? op.impactBasis, 400);
    const preservedItems = cleanList(meta?.preservedItems ?? op.preservedItems, 6, 200);
    const stageRefs = cleanList(meta?.stageRefs ?? op.stageRefs, 6, 120);
    const dependsOn = acyclicDeps.get(op.id);

    return {
      ...op,
      scopeClass,
      recommendedAction,
      ...(impactBasis ? { impactBasis } : {}),
      ...(dependsOn && dependsOn.length > 0 ? { dependsOn } : {}),
      ...(preservedItems ? { preservedItems } : {}),
      ...(stageRefs ? { stageRefs } : {}),
    };
  });
}

function resolveAuthoritativeStageScopeMode(
  crossStageContext: BookEditCrossStageContext | null | undefined,
): BookEditStageScopeMode | undefined {
  const mode = crossStageContext?.macroRoadmap?.stageScopeMode;
  if (mode === "expanding" || mode === "fixed_stage" || mode === "episodic" || mode === "flexible") {
    return mode;
  }
  return undefined;
}

export function buildAuthoritativePreservedSummary(params: {
  rawPreservedSummary?: readonly RawPreservedSummaryInput[] | null;
  crossStageContext?: BookEditCrossStageContext | null;
  operations: readonly BookEditOperation[];
  writtenChapterImpactCount: number;
  isEn?: boolean;
}): BookEditPreservedSummaryItem[] {
  const { rawPreservedSummary, crossStageContext, operations, writtenChapterImpactCount, isEn = false } = params;
  const result: BookEditPreservedSummaryItem[] = [];
  const seenScopes = new Set<string>();

  for (const raw of rawPreservedSummary ?? []) {
    const scope = cleanText(raw.scope, 120);
    const items = cleanList(raw.items, 8, 360);
    if (!scope || !items) continue;
    seenScopes.add(scope.toLowerCase());
    const basis = cleanText(raw.basis, 300);
    result.push({
      scope,
      items,
      ...(basis ? { basis } : {}),
    });
  }

  // Always make written-prose protection explicit when written chapters are impacted.
  if (writtenChapterImpactCount > 0 && !Array.from(seenScopes).some((s) => s.includes("正文") || s.includes("prose") || s.includes("written"))) {
    result.push({
      scope: isEn ? "Written chapters" : "已写正文",
      items: [
        isEn
          ? `Default protection keeps ${writtenChapterImpactCount} written chapter(s) unchanged until you explicitly review prose.`
          : `默认保留 ${writtenChapterImpactCount} 章已写正文，确认本方案不会静默改写已保存内容。`,
      ],
    });
  }

  // Surface fixed-stage boundary explicitly when the book uses a locked single stage and no explicit world/roadmap/goal boundary override was proposed.
  const mode = resolveAuthoritativeStageScopeMode(crossStageContext);
  const touchesWorldBounds = operations.some(
    (op) => op.targetType === "world"
      || op.targetType === "book_contract"
      || (op.targetType === "book_roadmap" && Boolean(op.stageScopeMode || op.bookBounds))
      || (op.targetType === "book_goal" && op.field === "world_reach"),
  );
  if (mode === "fixed_stage" && !touchesWorldBounds) {
    const fixedScope = isEn ? "Fixed single-stage boundary" : "固定单舞台边界";
    if (!seenScopes.has(fixedScope.toLowerCase())) {
      result.push({
        scope: fixedScope,
        items: [
          cleanText(crossStageContext?.macroRoadmap?.bookBounds, 360)
            || (isEn ? "Keep the story anchored to its author-locked single stage without unrequested map expansion." : "保持作者锁定的单舞台空间，不擅自扩展额外大地图。"),
        ],
        basis: isEn ? "Author-locked stage scope mode: fixed_stage" : "依据本书已确认的固定单舞台模式",
      });
    }
  }

  // Surface preserved ending direction if ending flavor exists and no operation alters goal, roadmap, or book_contract readingPromise/escalationLadder.
  const touchesEndingContract = operations.some(
    (op) => op.targetType === "book_goal"
      || op.targetType === "book_roadmap"
      || (op.targetType === "book_contract" && (op.field === "readingPromise" || op.field === "escalationLadder")),
  );
  if (
    crossStageContext?.macroEndingFlavor
    && !touchesEndingContract
    && result.length < 8
    && !Array.from(seenScopes).some((s) => s.includes("结局") || s.includes("终局") || s.includes("ending"))
  ) {
    const endingItem = cleanText(crossStageContext.macroEndingFlavor, 360);
    const mechanicsItem = cleanText(crossStageContext.macroMechanicsSummary, 360);
    const items = [endingItem, mechanicsItem].filter((item): item is string => Boolean(item));
    if (items.length > 0) {
      result.push({
        scope: isEn ? "Book-wide mechanics & ending" : "全书机制与结局方向",
        items,
        basis: isEn ? "Unmodified in this revision plan" : "本次修改未触动终局方向与核心机制",
      });
    }
  }

  return result.slice(0, 8);
}

function shortOperationTitle(op: BookEditOperation): string {
  switch (op.targetType) {
    case "book_goal":
      return `全书目标·${op.label}`;
    case "book_roadmap":
      return "全书发展路线";
    case "book_contract":
      return op.label;
    case "character":
      return `${op.characterName}·${op.label}`;
    case "character_create":
      return `新增角色 ${op.name}`;
    case "character_relation":
      return `${op.sourceCharacterName}↔${op.targetCharacterName}`;
    case "volume":
      return `第${op.volumeOrder}卷·${op.label}`;
    case "chapter_plan":
      return `第${op.chapterOrder}章·${op.label}`;
    case "world":
      return `${op.worldName}·${op.label}`;
    case "world_force":
      return `${op.worldName}·${op.name}`;
    case "payoff_ledger":
      return `伏笔「${op.title}」`;
    case "resource_ledger":
      return `资源「${op.name}」`;
    case "chapter_plan_structure":
      return `第${op.chapterOrder}章结构`;
    case "outline_range_replan":
      return `第${op.fromChapterOrder}–${op.toChapterOrder}章重排`;
    case "steering_directive":
      return `创作要求「${op.title}」`;
  }
}

function summarizeOperationNames(ops: readonly BookEditOperation[], isEn: boolean): string {
  const MAX_SHOWN = 3;
  const shown = ops
    .slice(0, MAX_SHOWN)
    .map((item) => cleanText(shortOperationTitle(item), 24) ?? item.id)
    .join(isEn ? ", " : "、");
  if (ops.length <= MAX_SHOWN) {
    return shown;
  }
  return isEn ? `${shown} and ${ops.length - MAX_SHOWN} more` : `${shown} 等 ${ops.length} 项`;
}

/**
 * Deterministically evaluates remaining operation dependencies for initial preview,
 * interactive partial selection, and post-partial-apply re-evaluation.
 */
export function reevaluateBookEditPlanDependencies(
  plan: Pick<BookEditPlan, "operations" | "appliedOperationIds">,
  options?: {
    selectedOperationIds?: ReadonlySet<string>;
    isEn?: boolean;
  },
): BookEditDependencyWarning[] {
  const isEn = options?.isEn ?? false;
  const appliedSet = new Set(plan.appliedOperationIds);
  const selectedSet = options?.selectedOperationIds;
  const opById = new Map(plan.operations.map((op) => [op.id, op]));
  const warnings: BookEditDependencyWarning[] = [];

  for (const op of plan.operations) {
    if (appliedSet.has(op.id)) {
      continue;
    }
    const deps = (op.dependsOn ?? []).filter((depId) => opById.has(depId));
    if (deps.length === 0) {
      continue;
    }

    const opTitle = cleanText(shortOperationTitle(op), 36) ?? op.id;
    const satisfiedAfterPartial = deps.filter((depId) => appliedSet.has(depId));
    const missingUnapplied = deps.filter((depId) => !appliedSet.has(depId));

    if (selectedSet) {
      if (!selectedSet.has(op.id)) {
        continue;
      }
      const missingInSelection = missingUnapplied.filter((depId) => !selectedSet.has(depId));
      if (missingInSelection.length > 0) {
        const names = summarizeOperationNames(missingInSelection.map((depId) => opById.get(depId)!), isEn);
        warnings.push({
          operationId: op.id,
          missingDependencyIds: missingInSelection.slice(0, 10),
          status: "missing_upstream",
          message: cleanText(
            isEn
              ? `“${opTitle}” depends on unselected upstream change(s): ${names}.`
              : `「${opTitle}」依赖尚未勾选的前置修改：${names}。`,
            390,
          )!,
          suggestedFix: cleanText(
            isEn
              ? "Include the upstream change(s) together, or uncheck this dependent item."
              : "建议同时勾选前置修改，或先取消勾选此项以免产生设定矛盾。",
            230,
          ),
        });
      }
      continue;
    }

    if (missingUnapplied.length > 0) {
      const upstreamPreserve = missingUnapplied.filter(
        (depId) => opById.get(depId)?.recommendedAction === "preserve",
      );
      const names = summarizeOperationNames(missingUnapplied.map((depId) => opById.get(depId)!), isEn);
      if (upstreamPreserve.length > 0) {
        warnings.push({
          operationId: op.id,
          missingDependencyIds: missingUnapplied.slice(0, 10),
          status: "upstream_not_recommended",
          message: cleanText(
            isEn
              ? `“${opTitle}” relies on “${names}”, which is currently marked to preserve.`
              : `「${opTitle}」依赖「${names}」，但前置项当前建议保留。`,
            390,
          )!,
          suggestedFix: cleanText(
            isEn
              ? "Confirm whether you want to revise the upstream item or skip this dependent update."
              : "请确认是否一并放开前置项，或保留当前设定不应用此项。",
            230,
          ),
        });
      } else if (appliedSet.size > 0) {
        warnings.push({
          operationId: op.id,
          missingDependencyIds: missingUnapplied.slice(0, 10),
          status: "missing_upstream",
          message: cleanText(
            isEn
              ? `After partial adoption, “${opTitle}” still needs upstream change(s): ${names}.`
              : `部分采纳后，「${opTitle}」仍依赖未生效的前置项：${names}。`,
            390,
          )!,
          suggestedFix: cleanText(
            isEn
              ? "Apply the remaining upstream item(s) together with this change."
              : "建议在下一轮将前置项与此项一并勾选应用。",
            230,
          ),
        });
      }
    } else if (appliedSet.size > 0 && satisfiedAfterPartial.length === deps.length) {
      const names = summarizeOperationNames(satisfiedAfterPartial.map((depId) => opById.get(depId)!), isEn);
      warnings.push({
        operationId: op.id,
        missingDependencyIds: [],
        status: "ready_after_partial_apply",
        message: cleanText(
          isEn
            ? `Upstream change(s) (${names}) are already applied; “${opTitle}” can now be applied safely.`
            : `前置修改（${names}）已生效，现在可以安全采纳「${opTitle}」。`,
          390,
        )!,
      });
    }
  }

  return warnings;
}

export function enrichResolvedBookEditPlan(params: {
  plan: BookEditPlan;
  rawMetaByOpId: ReadonlyMap<string, RawOperationImpactMeta>;
  rawPreservedSummary?: readonly RawPreservedSummaryInput[] | null;
  crossStageContext?: BookEditCrossStageContext | null;
  isEn?: boolean;
}): BookEditPlan {
  const operations = attachOperationImpactMetadata({
    operations: params.plan.operations,
    rawMetaByOpId: params.rawMetaByOpId,
  });
  const stageScopeMode = resolveAuthoritativeStageScopeMode(params.crossStageContext);
  const preservedSummary = buildAuthoritativePreservedSummary({
    rawPreservedSummary: params.rawPreservedSummary,
    crossStageContext: params.crossStageContext,
    operations,
    writtenChapterImpactCount: params.plan.writtenChapterImpacts.length,
    isEn: params.isEn,
  });
  const dependencyWarnings = reevaluateBookEditPlanDependencies(
    { operations, appliedOperationIds: params.plan.appliedOperationIds },
    { isEn: params.isEn },
  );

  return {
    ...params.plan,
    operations,
    ...(stageScopeMode ? { stageScopeMode } : {}),
    ...(preservedSummary.length > 0 ? { preservedSummary } : {}),
    ...(dependencyWarnings.length > 0 ? { dependencyWarnings } : {}),
  };
}
