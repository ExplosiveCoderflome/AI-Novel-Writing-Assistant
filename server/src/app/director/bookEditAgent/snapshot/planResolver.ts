import type {
  BookEditInspectedSource,
  BookEditOperation,
  BookEditPlan,
  BookEditSuggestedAction,
  BookEditWrittenChapterImpact,
} from "@ai-novel/shared/types/director/bookEditAgent";
import type { BookEditAgentRawOutput } from "../../../../prompting/prompts/novel/director/bookEditAgent.prompt";
import {
  resolveBookGoalOperation,
  resolveBookRoadmapOperation,
} from "../executors/bookGoalExecutor";
import {
  formatPayoffLedgerBeforeSummary,
  formatResourceLedgerBeforeSummary,
} from "../executors/ledgerExecutors";
import { fingerprintOutlineRange, formatOutlineRangeBeforeSummary } from "../executors/outlineRangeExecutor";
import { enrichResolvedBookEditPlan, type RawOperationImpactMeta } from "../planImpactResolver";
import {
  CHAPTER_PLAN_FIELD_LABELS,
  CHARACTER_FIELD_LABELS,
  CONTRACT_FIELD_LABELS,
  VOLUME_FIELD_LABELS,
  WORLD_FIELD_LABELS,
  buildPendingCharacterIndex,
  formatCharacterRelationBeforeSummary,
  formatWorldForceBeforeSummary,
  isValidBookEditCastRole,
  isValidBookEditGender,
} from "../snapshotFormatters";
import type { BookEditSnapshot } from "./contracts";

function cleanStr(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export function resolveRawOutputToBookEditPlan(
  raw: BookEditAgentRawOutput,
  snapshot: BookEditSnapshot,
  planId: string,
  inspectedSources: BookEditInspectedSource[] = [],
): BookEditPlan | null {
  const charById = new Map(snapshot.characters.map(c => [c.id, c]));
  const relationById = new Map((snapshot.characterRelations ?? []).map(r => [r.id, r]));
  const payoffById = new Map((snapshot.payoffs ?? []).map(p => [p.id, p]));
  const resourceById = new Map((snapshot.resources ?? []).map(r => [r.id, r]));
  const volById = new Map(snapshot.volumes.map(v => [v.id, v]));
  const planById = new Map(snapshot.chapterPlans.map(p => [p.planId, p]));
  const directiveById = new Map(snapshot.directives.map(d => [d.id, d]));
  const writtenById = new Map(snapshot.writtenChapters.map(ch => [ch.chapterId, ch]));
  const maxWrittenOrder = snapshot.writtenChapters.reduce((max, ch) => Math.max(max, ch.order), 0);

  const operations: BookEditOperation[] = [];
  const rawMetaByOpId = new Map<string, RawOperationImpactMeta>();
  const impactMap = new Map<string, BookEditWrittenChapterImpact>();
  const pendingCharacters = buildPendingCharacterIndex(raw.operations, snapshot.characters);

  for (const rawImpact of raw.writtenChapterImpacts) {
    const written = writtenById.get(rawImpact.chapterId);
    if (!written) continue;
    impactMap.set(written.chapterId, {
      chapterId: written.chapterId,
      chapterOrder: written.order,
      chapterTitle: written.title,
      proseFingerprint: written.proseFingerprint,
      reason: rawImpact.reason,
    });
  }

  let seq = 0;
  for (const op of raw.operations) {
    seq += 1;
    const id = `op_${seq}`;
    rawMetaByOpId.set(id, op);
    if (op.targetType === "book_goal") {
      const resolved = resolveBookGoalOperation({
        id,
        field: op.field,
        after: op.after,
        source: op.source,
        reason: op.reason,
        currentGoal: snapshot.crossStageContext?.bookGoal,
      });
      if (resolved) operations.push(resolved);
      continue;
    }

    if (op.targetType === "book_roadmap") {
      const resolved = resolveBookRoadmapOperation({
        id,
        stageScopeMode: op.stageScopeMode,
        bookBounds: op.bookBounds,
        stages: op.stages,
        reason: op.reason,
        currentRoadmap: snapshot.crossStageContext?.macroRoadmap,
        isEn: snapshot.writingLanguage === "en",
      });
      if (resolved) operations.push(resolved);
      continue;
    }

    if (op.targetType === "book_contract") {
      if (!snapshot.bookContract) continue;
      const before = snapshot.bookContract[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "book_contract",
        field: op.field,
        label: CONTRACT_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "character") {
      const target = charById.get(op.characterId);
      if (!target) continue;
      const before = target.fields[op.field] ?? "";
      const after = op.after.trim();
      if (op.field === "castRole" && after && !isValidBookEditCastRole(after)) continue;
      if (op.field === "gender" && after && !isValidBookEditGender(after)) continue;
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "character",
        characterId: target.id,
        characterName: target.name,
        field: op.field,
        label: CHARACTER_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "volume") {
      const target = volById.get(op.volumeId);
      if (!target) continue;
      const before = target.fields[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "volume",
        volumeId: target.id,
        volumeOrder: target.order,
        volumeTitle: target.title,
        field: op.field,
        label: VOLUME_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "chapter_plan") {
      const target = planById.get(op.planId);
      if (!target) continue;
      if (snapshot.preservedChapterFields?.[target.planId]?.includes(op.field)) {
        console.warn("[book-edit-agent] dropped chapter_plan op on outline-preserved field:", target.planId, op.field);
        continue;
      }
      const before = target.fields[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      if (target.hasWrittenProse) {
        const written = target.linkedChapterId ? writtenById.get(target.linkedChapterId) : null;
        if (written && !impactMap.has(written.chapterId)) {
          impactMap.set(written.chapterId, {
            chapterId: written.chapterId,
            chapterOrder: written.order,
            chapterTitle: written.title,
            proseFingerprint: written.proseFingerprint,
            reason: op.reason,
          });
        }
      }
      operations.push({
        id,
        targetType: "chapter_plan",
        planId: target.planId,
        volumeId: target.volumeId,
        chapterOrder: target.chapterOrder,
        chapterTitle: target.fields.title || `第 ${target.chapterOrder} 章`,
        field: op.field,
        label: CHAPTER_PLAN_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "world") {
      if (!snapshot.world || snapshot.world.id !== op.worldId) continue;
      const before = snapshot.world.fields[op.field] ?? "";
      const after = op.after.trim();
      if (before.trim() === after) continue;
      operations.push({
        id,
        targetType: "world",
        worldId: snapshot.world.id,
        worldName: snapshot.world.name,
        field: op.field,
        label: WORLD_FIELD_LABELS[op.field],
        before,
        after,
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "world_force") {
      if (!snapshot.world || snapshot.world.id !== op.worldId) continue;
      if (op.action === "update") {
        const existing = op.forceId ? snapshot.world.forces.find(item => item.id === op.forceId) : null;
        if (!existing) continue;
        const beforeParts = formatWorldForceBeforeSummary(existing);
        operations.push({
          id,
          targetType: "world_force",
          action: "update",
          worldId: snapshot.world.id,
          worldName: snapshot.world.name,
          forceId: existing.id,
          name: cleanStr(op.name) || existing.name,
          forceType: cleanStr(op.forceType) || existing.type,
          summary: cleanStr(op.summary) || existing.summary,
          baseOfPower: cleanStr(op.baseOfPower) || existing.baseOfPower,
          currentObjective: cleanStr(op.currentObjective) || existing.currentObjective,
          pressure: cleanStr(op.pressure) || existing.pressure,
          ...(cleanStr(op.leader) ? { leader: cleanStr(op.leader) } : existing.leader ? { leader: existing.leader } : {}),
          narrativeRole: cleanStr(op.narrativeRole) || existing.narrativeRole,
          before: beforeParts,
          reason: op.reason,
        });
      } else {
        const name = cleanStr(op.name);
        if (!name) continue;
        operations.push({
          id,
          targetType: "world_force",
          action: "add",
          worldId: snapshot.world.id,
          worldName: snapshot.world.name,
          name,
          forceType: cleanStr(op.forceType) || "势力",
          summary: cleanStr(op.summary),
          baseOfPower: cleanStr(op.baseOfPower),
          currentObjective: cleanStr(op.currentObjective),
          pressure: cleanStr(op.pressure),
          ...(cleanStr(op.leader) ? { leader: cleanStr(op.leader) } : {}),
          narrativeRole: cleanStr(op.narrativeRole),
          reason: op.reason,
        });
      }
      continue;
    }

    if (op.targetType === "character_create") {
      if (!pendingCharacters.acceptedOpIds.has(id)) continue;
      const name = cleanStr(op.name);
      const castRole = op.castRole && isValidBookEditCastRole(op.castRole) ? op.castRole : undefined;
      const gender = op.gender && isValidBookEditGender(op.gender) ? op.gender : undefined;
      operations.push({
        id,
        targetType: "character_create",
        name,
        role: cleanStr(op.role) || "配角",
        ...(castRole ? { castRole } : {}),
        ...(gender ? { gender } : {}),
        relationToProtagonist: cleanStr(op.relationToProtagonist),
        storyFunction: cleanStr(op.storyFunction),
        personality: cleanStr(op.personality),
        background: cleanStr(op.background),
        outerGoal: cleanStr(op.outerGoal),
        currentGoal: cleanStr(op.currentGoal),
        secret: cleanStr(op.secret),
        voiceTexture: cleanStr(op.voiceTexture),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "character_relation") {
      const sourceChar = pendingCharacters.resolveEndpoint(op.sourceCharacterId, charById);
      const targetChar = pendingCharacters.resolveEndpoint(op.targetCharacterId, charById);
      if (!sourceChar || !targetChar || sourceChar.id === targetChar.id) continue;
      const hasPendingEndpoint = Boolean(sourceChar.pendingOpId || targetChar.pendingOpId);
      const existingById = !hasPendingEndpoint && op.relationId ? relationById.get(op.relationId) : undefined;
      const existingByPair = !hasPendingEndpoint
        ? (snapshot.characterRelations ?? []).find(rel =>
          (rel.sourceCharacterId === sourceChar.id && rel.targetCharacterId === targetChar.id)
          || (rel.sourceCharacterId === targetChar.id && rel.targetCharacterId === sourceChar.id),
        )
        : undefined;
      const existing = existingById ?? existingByPair;
      const action: "add" | "update" = hasPendingEndpoint ? "add" : (existing ? "update" : op.action);
      if (action === "update" && !existing) continue;
      if (hasPendingEndpoint) {
        const currentMeta = rawMetaByOpId.get(id) ?? {};
        const mergedDeps = new Set<string>();
        if (sourceChar.pendingOpId) mergedDeps.add(sourceChar.pendingOpId);
        if (targetChar.pendingOpId) mergedDeps.add(targetChar.pendingOpId);
        for (const dep of currentMeta.dependsOn ?? []) {
          mergedDeps.add(dep);
        }
        rawMetaByOpId.set(id, { ...currentMeta, dependsOn: [...mergedDeps] });
      }
      const beforeParts = existing
        ? formatCharacterRelationBeforeSummary(existing)
        : undefined;
      operations.push({
        id,
        targetType: "character_relation",
        action,
        ...(existing ? { relationId: existing.id } : {}),
        sourceCharacterId: existing ? existing.sourceCharacterId : sourceChar.id,
        sourceCharacterName: existing ? existing.sourceCharacterName : sourceChar.name,
        targetCharacterId: existing ? existing.targetCharacterId : targetChar.id,
        targetCharacterName: existing ? existing.targetCharacterName : targetChar.name,
        surfaceRelation: cleanStr(op.surfaceRelation) || existing?.surfaceRelation || "关联人物",
        hiddenTension: cleanStr(op.hiddenTension) || existing?.hiddenTension || "",
        conflictSource: cleanStr(op.conflictSource) || existing?.conflictSource || "",
        secretAsymmetry: cleanStr(op.secretAsymmetry) || existing?.secretAsymmetry || "",
        dynamicLabel: cleanStr(op.dynamicLabel) || existing?.dynamicLabel || "",
        nextTurnPoint: cleanStr(op.nextTurnPoint) || existing?.nextTurnPoint || "",
        ...(beforeParts ? { before: beforeParts } : {}),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "payoff_ledger") {
      const existingById = op.ledgerId ? payoffById.get(op.ledgerId) : undefined;
      const existingByTitle = (snapshot.payoffs ?? []).find(item => item.title.trim() === cleanStr(op.title));
      const existing = existingById ?? existingByTitle;
      const action: "add" | "update" = existing ? "update" : op.action;
      if (action === "update" && !existing) continue;
      operations.push({
        id,
        targetType: "payoff_ledger",
        action,
        ...(existing ? { ledgerId: existing.id } : {}),
        title: cleanStr(op.title) || existing!.title,
        summary: cleanStr(op.summary) || existing?.summary || "",
        ...(op.scopeType != null
          ? { scopeType: op.scopeType }
          : action === "add"
            ? { scopeType: "book" as const }
            : {}),
        ...(op.currentStatus != null
          ? { currentStatus: op.currentStatus }
          : action === "add"
            ? { currentStatus: "setup" as const }
            : {}),
        ...(op.targetStartChapterOrder !== undefined ? { targetStartChapterOrder: op.targetStartChapterOrder } : {}),
        ...(op.targetEndChapterOrder !== undefined ? { targetEndChapterOrder: op.targetEndChapterOrder } : {}),
        ...(op.statusReason != null ? { statusReason: cleanStr(op.statusReason) } : {}),
        ...(existing ? { before: formatPayoffLedgerBeforeSummary(existing) } : {}),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "resource_ledger") {
      const existingById = op.resourceId ? resourceById.get(op.resourceId) : undefined;
      const existingByName = (snapshot.resources ?? []).find(item => item.name.trim() === cleanStr(op.name));
      const existing = existingById ?? existingByName;
      const action: "add" | "update" = existing ? "update" : op.action;
      if (action === "update" && !existing) continue;
      const holder = op.holderCharacterId ? charById.get(op.holderCharacterId) : null;
      if (op.holderCharacterId && !holder) continue;
      operations.push({
        id,
        targetType: "resource_ledger",
        action,
        ...(existing ? { resourceId: existing.id } : {}),
        name: cleanStr(op.name) || existing!.name,
        summary: cleanStr(op.summary) || existing?.summary || "",
        ...(op.resourceType != null
          ? { resourceType: op.resourceType }
          : action === "add"
            ? { resourceType: "clue" as const }
            : {}),
        ...(op.narrativeFunction != null
          ? { narrativeFunction: op.narrativeFunction }
          : action === "add"
            ? { narrativeFunction: "clue" as const }
            : {}),
        ...(op.status != null
          ? { status: op.status }
          : action === "add"
            ? { status: "available" as const }
            : {}),
        ...(holder
          ? { holderCharacterId: holder.id, holderCharacterName: holder.name }
          : op.holderCharacterId === null
            ? { holderCharacterId: null, holderCharacterName: null }
            : {}),
        ...(op.readerKnows != null ? { readerKnows: op.readerKnows } : {}),
        ...(op.holderKnows != null ? { holderKnows: op.holderKnows } : {}),
        ...(existing ? { before: formatResourceLedgerBeforeSummary(existing) } : {}),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "chapter_plan_structure") {
      if (snapshot.hasOutlineBinding) {
        console.warn("[book-edit-agent] dropped chapter_plan_structure on outline-bound novel:", snapshot.novelId);
        continue;
      }
      if (op.chapterOrder <= maxWrittenOrder) {
        console.warn("[book-edit-agent] dropped chapter_plan_structure inside written range:", op.chapterOrder, "<=", maxWrittenOrder);
        continue;
      }
      const rawVolumeId = cleanStr(op.volumeId);
      if (op.action === "remove") {
        const targetPlan = (op.planId ? planById.get(op.planId) : undefined)
          ?? (rawVolumeId ? snapshot.chapterPlans.find(p => p.volumeId === rawVolumeId && p.chapterOrder === op.chapterOrder) : undefined)
          ?? snapshot.chapterPlans.find(p => p.chapterOrder === op.chapterOrder);
        if (!targetPlan || targetPlan.hasWrittenProse || targetPlan.chapterOrder <= maxWrittenOrder) {
          console.warn("[book-edit-agent] dropped chapter_plan_structure remove:", op.planId, op.chapterOrder);
          continue;
        }
        const volume = volById.get(targetPlan.volumeId) ?? (rawVolumeId ? volById.get(rawVolumeId) : undefined);
        if (!volume) continue;
        operations.push({
          id,
          targetType: "chapter_plan_structure",
          action: "remove",
          volumeId: volume.id,
          volumeOrder: volume.order,
          planId: targetPlan.planId,
          chapterOrder: targetPlan.chapterOrder,
          title: targetPlan.fields.title || cleanStr(op.title) || `第 ${targetPlan.chapterOrder} 章`,
          summary: targetPlan.fields.summary,
          purpose: targetPlan.fields.purpose,
          taskSheet: targetPlan.fields.taskSheet,
          mustAvoid: targetPlan.fields.mustAvoid,
          before: targetPlan.fields.title,
          reason: op.reason,
        });
      } else {
        const title = cleanStr(op.title);
        if (!title) continue;
        const neighborPlan = snapshot.chapterPlans.find(p => p.chapterOrder === op.chapterOrder)
          ?? snapshot.chapterPlans.find(p => p.chapterOrder === op.chapterOrder - 1)
          ?? snapshot.chapterPlans[snapshot.chapterPlans.length - 1];
        const volume = (rawVolumeId ? volById.get(rawVolumeId) : undefined)
          ?? (neighborPlan ? volById.get(neighborPlan.volumeId) : undefined)
          ?? snapshot.volumes[snapshot.volumes.length - 1];
        if (!volume) continue;
        operations.push({
          id,
          targetType: "chapter_plan_structure",
          action: "insert",
          volumeId: volume.id,
          volumeOrder: volume.order,
          chapterOrder: op.chapterOrder,
          title,
          summary: cleanStr(op.summary) || title,
          purpose: cleanStr(op.purpose),
          taskSheet: cleanStr(op.taskSheet),
          mustAvoid: cleanStr(op.mustAvoid),
          reason: op.reason,
        });
      }
      continue;
    }

    if (op.targetType === "outline_range_replan") {
      const fromOrder = op.fromChapterOrder ?? op.fromChapter ?? 0;
      const toOrder = op.toChapterOrder ?? op.toChapter ?? 0;
      if (fromOrder <= maxWrittenOrder || toOrder < fromOrder) {
        console.warn("[book-edit-agent] dropped outline_range_replan inside written range:", fromOrder, toOrder, "maxWritten=", maxWrittenOrder);
        continue;
      }
      const rawVolumeId = cleanStr(op.volumeId);
      const exactVol = rawVolumeId ? volById.get(rawVolumeId) : undefined;
      const exactVolRange = exactVol
        ? snapshot.chapterPlans
          .filter(p => p.volumeId === exactVol.id && p.chapterOrder >= fromOrder && p.chapterOrder <= toOrder)
          .sort((a, b) => a.chapterOrder - b.chapterOrder)
        : [];
      const anyVolRange = snapshot.chapterPlans
        .filter(p => p.chapterOrder >= fromOrder && p.chapterOrder <= toOrder)
        .sort((a, b) => a.chapterOrder - b.chapterOrder);
      const inRange = exactVolRange.length > 0 ? exactVolRange : anyVolRange;
      if (inRange.length === 0 || inRange.some(p => p.hasWrittenProse)) {
        console.warn("[book-edit-agent] dropped outline_range_replan: no valid unwritten chapters in range", fromOrder, toOrder);
        continue;
      }
      const normalizedChapters = op.chapters.map(draft => ({
        title: cleanStr(draft.title),
        summary: cleanStr(draft.summary),
        purpose: cleanStr(draft.purpose),
        taskSheet: cleanStr(draft.taskSheet),
        mustAvoid: cleanStr(draft.mustAvoid),
      })).filter(draft => draft.title && draft.summary);
      if (normalizedChapters.length === 0) continue;
      if (snapshot.hasOutlineBinding) {
        const hasLockedChapter = inRange.some(p => (snapshot.preservedChapterFields?.[p.planId]?.length ?? 0) > 0);
        if (hasLockedChapter || normalizedChapters.length !== inRange.length) {
          console.warn(
            "[book-edit-agent] dropped outline_range_replan on outline-bound novel:",
            { hasLockedChapter, nextCount: normalizedChapters.length, prevCount: inRange.length },
          );
          continue;
        }
      }

      const distinctVolumeIds = Array.from(new Set(inRange.map(p => p.volumeId)));
      if (distinctVolumeIds.length !== 1) {
        const primaryVolumeId = exactVol && distinctVolumeIds.includes(exactVol.id) ? exactVol.id : inRange[0].volumeId;
        const primaryVolume = volById.get(primaryVolumeId);
        const primaryRange = inRange.filter(p => p.volumeId === primaryVolumeId);
        if (!primaryVolume || primaryRange.length === 0) continue;
        const replacements = normalizedChapters.slice(0, primaryRange.length);
        operations.push({
          id,
          targetType: "outline_range_replan",
          volumeId: primaryVolume.id,
          volumeOrder: primaryVolume.order,
          fromChapterOrder: primaryRange[0].chapterOrder,
          toChapterOrder: primaryRange[primaryRange.length - 1].chapterOrder,
          chapters: replacements,
          before: formatOutlineRangeBeforeSummary(
            primaryRange.map(p => ({ chapterOrder: p.chapterOrder, title: p.fields.title })),
          ),
          beforeFingerprint: fingerprintOutlineRange(primaryRange, replacements.length !== primaryRange.length),
          reason: op.reason,
        });
        continue;
      }
      const resolvedVolume = volById.get(distinctVolumeIds[0]);
      if (!resolvedVolume) continue;
      if (rawVolumeId && resolvedVolume.id !== rawVolumeId) {
        console.warn("[book-edit-agent] normalized volumeId mismatch on outline_range_replan:", rawVolumeId, "->", resolvedVolume.id);
      }
      operations.push({
        id,
        targetType: "outline_range_replan",
        volumeId: resolvedVolume.id,
        volumeOrder: resolvedVolume.order,
        fromChapterOrder: inRange[0].chapterOrder,
        toChapterOrder: inRange[inRange.length - 1].chapterOrder,
        chapters: normalizedChapters,
        before: formatOutlineRangeBeforeSummary(
          inRange.map(p => ({ chapterOrder: p.chapterOrder, title: p.fields.title })),
        ),
        beforeFingerprint: fingerprintOutlineRange(inRange, normalizedChapters.length !== inRange.length),
        reason: op.reason,
      });
      continue;
    }

    if (op.targetType === "steering_directive") {
      if (op.action === "remove") {
        if (!op.directiveId || !directiveById.has(op.directiveId)) continue;
      }
      operations.push({
        id,
        targetType: "steering_directive",
        action: op.action,
        ...(op.directiveId ? { directiveId: op.directiveId } : {}),
        scope: op.scope,
        title: op.title,
        content: op.content,
        reason: op.reason,
      });
    }
  }

  const suggestedActions: BookEditSuggestedAction[] = [];
  const writtenOrders = new Set(snapshot.writtenChapters.map(chapter => chapter.order));
  let nextUnwritten = 1;
  while (writtenOrders.has(nextUnwritten)) nextUnwritten++;
  for (const rawAction of raw.suggestedActions ?? []) {
    if (rawAction.kind === "start_chapter_writing") {
      const from = Math.max(1, rawAction.fromChapter);
      if (snapshot.hasOutlineBinding) {
        if (from !== nextUnwritten || from > (snapshot.estimatedChapterCount ?? 0)
          || suggestedActions.some(action => action.kind === "start_chapter_writing")) continue;
        const english = snapshot.writingLanguage === "en";
        suggestedActions.push({
          kind: "start_chapter_writing",
          fromChapter: from,
          toChapter: from,
          driver: "assisted",
          label: english ? `Review chapter ${from} before writing` : `核对并开写第 ${from} 章`,
          reason: english ? "This outline-bound book writes one chapter at a time." : "按大纲创作需逐章核对后开写。",
        });
        continue;
      }
      const to = Math.max(from, rawAction.toChapter);
      suggestedActions.push({
        kind: "start_chapter_writing",
        fromChapter: from,
        toChapter: to,
        ...(rawAction.driver ? { driver: rawAction.driver } : {}),
        label: rawAction.label.trim(),
        reason: rawAction.reason.trim(),
      });
    } else if (rawAction.kind === "pause_active_run") {
      suggestedActions.push({
        kind: "pause_active_run",
        label: rawAction.label.trim(),
        reason: rawAction.reason.trim(),
      });
    } else if (rawAction.kind === "open_character_rename") {
      const target = charById.get(rawAction.characterId);
      if (!target) continue;
      suggestedActions.push({
        kind: "open_character_rename",
        characterId: target.id,
        characterName: target.name,
        ...(rawAction.suggestedNewName?.trim() ? { suggestedNewName: rawAction.suggestedNewName.trim() } : {}),
        label: rawAction.label.trim(),
        reason: rawAction.reason.trim(),
      });
    }
  }

  const writtenChapterImpacts = [...impactMap.values()].sort((a, b) => a.chapterOrder - b.chapterOrder);
  if (
    operations.length === 0
    && writtenChapterImpacts.length === 0
    && inspectedSources.length === 0
    && suggestedActions.length === 0
  ) {
    return null;
  }

  const basePlan: BookEditPlan = {
    planId,
    summary: raw.planSummary.trim() || (operations.length > 0
      ? (snapshot.writingLanguage === "en" ? `Proposed ${operations.length} book edit(s)` : `共整理 ${operations.length} 项修改建议`)
      : suggestedActions.length > 0
        ? (snapshot.writingLanguage === "en" ? "Suggested workflow actions" : "建议的快捷推进动作")
        : (snapshot.writingLanguage === "en" ? "Verified book evidence" : "已查阅本书相关资料")),
    operations,
    writtenChapterImpacts,
    appliedOperationIds: [],
    status: "proposed",
    ...(snapshot.activeVolumeVersionId ? { sourceVolumeVersionId: snapshot.activeVolumeVersionId } : {}),
    ...(inspectedSources.length > 0 ? { inspectedSources } : {}),
    ...(suggestedActions.length > 0 ? { suggestedActions } : {}),
  };
  return enrichResolvedBookEditPlan({
    plan: basePlan,
    rawMetaByOpId,
    rawPreservedSummary: raw.preservedSummary,
    crossStageContext: snapshot.crossStageContext,
    isEn: snapshot.writingLanguage === "en",
  });
}
