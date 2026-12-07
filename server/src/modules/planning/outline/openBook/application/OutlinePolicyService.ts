import type { OutlineBookBinding, Prisma, PrismaClient } from "@prisma/client";
import { outlinePolicyPatchSchema, outlineSourceChangesInputSchema, type OutlinePolicyPatch } from "@ai-novel/shared/types/outlineOpenBook";
import type { VolumePlanDocument } from "@ai-novel/shared/types/novel";
import { patchOutlinePolicy, applyOutlinePolicy } from "../domain/policy";
import { OutlineOpenBookError } from "../domain/errors";
import { readOutlinePlanningState, type OutlinePlanningState } from "./OutlinePlanningContext";
import { syncableOutlineSourceChanges } from "../domain/sourceChanges";
import { getActiveVersionRow, persistActiveVolumeWorkspace, syncVolumeArc } from "../../../../../services/novel/volume/volumeWorkspacePersistence";
import { buildVolumeWorkspaceDocument } from "../../../../../services/novel/volume/volumeWorkspaceDocument";
import { withSqliteRetry } from "../../../../../db/sqliteRetry";
import { invalidateChangedPageContracts } from "../../../../../services/novel/volume/pageContract";
import { findActiveRunIdForEpoch, hasCurrentRecoverableFailedRun } from "../../../../director";
import { characterRenameBoundary } from "../../../../novel/characters/renaming";
export class OutlinePolicyService {
  constructor(private readonly db: PrismaClient) {}
  async update(projectId: string, raw: unknown) {
    const patch = outlinePolicyPatchSchema.parse(raw);
    return withSqliteRetry(() => this.db.$transaction(async tx => {
      const b = await tx.outlineBookBinding.findUnique({where: {projectId}});
      if (!b) throw new OutlineOpenBookError("OUTLINE_BINDING_NOT_FOUND", "这份大纲尚未开书。", 404);
      if (b.policyVersion !== patch.expectedPolicyVersion) throw new OutlineOpenBookError("OUTLINE_POLICY_CONFLICT", "保留策略已变化，请刷新后重试。");
      const state = await readOutlinePlanningState(tx, b.novelId);
      if (!state) throw new OutlineOpenBookError("OUTLINE_BINDING_INTEGRITY", "找不到采用的大纲。");
      return this.applyPolicy(tx, b, state, patch);
    }), {label: "outline-policy"});
  }

  async applySourceChanges(projectId: string, raw: unknown) {
    const input = outlineSourceChangesInputSchema.parse(raw);
    return withSqliteRetry(() => this.db.$transaction(async tx => {
      const binding = await tx.outlineBookBinding.findUnique({where: {projectId}});
      if (!binding) throw new OutlineOpenBookError("OUTLINE_BINDING_NOT_FOUND", "这份大纲尚未开书。", 404);

      // Share the book row lock with director preparation and retries.
      const novel = await tx.novel.update({
        where: {id: binding.novelId}, data: {directorEpoch: {increment: 0}}, select: {directorEpoch: true},
      });
      const rename = await characterRenameBoundary(tx, binding.novelId);
      if (rename) throw new OutlineOpenBookError("OUTLINE_SOURCE_SYNC_RENAME_BUSY", rename);
      const project = await tx.outlineProject.findUniqueOrThrow({where: {id: projectId}});
      const locked = await tx.outlineProject.updateMany({
        where: {id: projectId, currentRevisionId: input.sourceRevisionId, boundNovelId: binding.novelId, status: "active", updatedAt: project.updatedAt},
        data: {currentVersion: {increment: 0}, updatedAt: project.updatedAt},
      });
      if (locked.count !== 1 || input.sourceRevisionId === binding.revisionId) {
        throw new OutlineOpenBookError("OUTLINE_SOURCE_SYNC_STALE", "源大纲的修订已变化，请刷新差异后重试。");
      }
      const latest = await tx.outlineRevision.findFirstOrThrow({where: {id: input.sourceRevisionId, projectId}});
      const state = await readOutlinePlanningState(tx, binding.novelId);
      if (!state) throw new OutlineOpenBookError("OUTLINE_BINDING_INTEGRITY", "找不到采用的大纲。");
      if (state.ref.policyVersion !== input.expectedPolicyVersion) {
        throw new OutlineOpenBookError("OUTLINE_POLICY_CONFLICT", "本书采用的内容已变化，请刷新差异后重试。");
      }
      const activeRun = await findActiveRunIdForEpoch(tx, binding.novelId, novel.directorEpoch);
      const activeJob = await tx.generationJob.findFirst({
        where: {novelId: binding.novelId, OR: [{status: {in: ["queued", "running"]}}, {pendingManualRecovery: true}]},
        select: {id: true},
      });
      if (activeRun || activeJob) {
        throw new OutlineOpenBookError("OUTLINE_SOURCE_SYNC_BUSY", "请先完成或取消本书正在进行或等待恢复的创作，再应用大纲修订。");
      }
      if (await hasCurrentRecoverableFailedRun(tx, binding.novelId, novel.directorEpoch)) {
        throw new OutlineOpenBookError("OUTLINE_SOURCE_SYNC_BUSY", "请先重试并结束本书待恢复的写作步骤，再应用大纲修订。");
      }

      const available = syncableOutlineSourceChanges(state.document, JSON.parse(latest.documentJson), state.mapping, state.policy);
      const changes = input.fields.map(({nodeId, field}) => {
        const selected = available.find((change) => change.nodeId === nodeId && change.field === field);
        if (!selected) throw new OutlineOpenBookError("OUTLINE_SOURCE_SYNC_STALE", "选择的差异已变化，请刷新后重试。");
        return {nodeId, field, value: selected.after, mode: selected.after.trim() ? "preserve" as const : "fill_missing" as const};
      });
      const patch = {expectedPolicyVersion: input.expectedPolicyVersion, changes, confirmHardConstraintChange: false};
      const {policy, effective} = await this.writePolicy(tx, binding, state, patch);
      if (changes.some(change => change.field === "synopsis")) {
        const {synopsis, premise} = effective.story;
        await tx.novel.update({where: {id: binding.novelId}, data: {description: synopsis.trim() ? synopsis : premise}});
      }
      const summaries = changes.filter(change => change.field === "summary");
      if (summaries.length) {
        await this.writeSourceVolumeSummaries(tx, binding.novelId, state, summaries);
      }
      return {bindingId: binding.id, policyVersion: patch.expectedPolicyVersion + 1, policy};
    }), {label: "outline-source-changes"});
  }

  private async writePolicy(tx: Prisma.TransactionClient, b: OutlineBookBinding, state: OutlinePlanningState, patch: OutlinePolicyPatch) {
    const policy = patchOutlinePolicy(state.policy, patch);
    const effective = applyOutlinePolicy(state.document, policy);
    const changed = await tx.outlineBookBinding.updateMany({where: {id: b.id, policyVersion: patch.expectedPolicyVersion}, data: {policyJson: JSON.stringify(policy), policyVersion: {increment: 1}}});
    if (changed.count !== 1) throw new OutlineOpenBookError("OUTLINE_POLICY_CONFLICT", "保留策略已变化，请刷新后重试。");
    return {policy, effective};
  }

  private async writeSourceVolumeSummaries(
    tx: Prisma.TransactionClient, novelId: string, state: OutlinePlanningState, changes: Array<{nodeId: string; value: string}>,
  ) {
    const version = await getActiveVersionRow(novelId, tx);
    if (!version) throw new OutlineOpenBookError("OUTLINE_BINDING_INTEGRITY", "找不到本书的活动卷纲。");
    const snapshot = JSON.parse(version.contentJson) as VolumePlanDocument;
    const original = buildVolumeWorkspaceDocument(snapshot);
    for (const {nodeId, value} of changes) {
      const mapped = state.mapping.volumes.find(item => item.nodeId === nodeId);
      const volume = snapshot.volumes.find(item => item.id === mapped?.volumeId);
      if (!volume) throw new OutlineOpenBookError("OUTLINE_BINDING_INTEGRITY", "找不到采用该卷摘要的分卷。");
      volume.summary = value;
      const row = await tx.volumePlan.updateMany({where: {id: volume.id, novelId}, data: {summary: value}});
      if (row.count !== 1) throw new OutlineOpenBookError("OUTLINE_BINDING_INTEGRITY", "找不到采用该卷摘要的分卷。");
      await syncVolumeArc(tx, novelId, volume, ["summary"]);
    }
    const next = buildVolumeWorkspaceDocument(snapshot);
    snapshot.derivedOutline = next.derivedOutline;
    snapshot.derivedStructuredOutline = next.derivedStructuredOutline;
    const saved = await tx.volumePlanVersion.updateMany({
      where: {id: version.id, novelId, status: "active", contentJson: version.contentJson},
      data: {contentJson: JSON.stringify(snapshot)},
    });
    if (saved.count !== 1) throw new OutlineOpenBookError("OUTLINE_POLICY_CONFLICT", "本书卷纲已变化，请刷新后重试。");
    await tx.novel.updateMany({
      where: {id: novelId, OR: [{outline: null}, {outline: original.derivedOutline}]},
      data: {outline: next.derivedOutline},
    });
    await tx.novel.updateMany({
      where: {id: novelId, OR: [{structuredOutline: null}, {structuredOutline: original.derivedStructuredOutline}]},
      data: {structuredOutline: next.derivedStructuredOutline},
    });
  }

  private async applyPolicy(tx: Prisma.TransactionClient, b: OutlineBookBinding, state: OutlinePlanningState, patch: OutlinePolicyPatch) {
    const {policy, effective} = await this.writePolicy(tx, b, state, patch);
    const volumeFields: Record<string,string> = {title: "title", summary: "summary", promise: "mainPromise", pressure: "primaryPressureSource", protagonistChange: "protagonistChange", climax: "climax", endingHook: "nextVolumeHook"};
    const chapterFields: Record<string,string> = {title: "title", summary: "summary", purpose: "purpose"};
    let workspace = state.baseline ? structuredClone(state.baseline) : null;
    for (const change of patch.changes) {
      if (!("value" in change)) continue;
      const v = state.mapping.volumes.find(v => v.nodeId === change.nodeId);
      const c = state.mapping.chapters.find(c => c.nodeId === change.nodeId);
      const character = state.mapping.characters.find(c => c.nodeId === change.nodeId);
      if (v && workspace && volumeFields[change.field]) {
        const target = workspace.volumes.find(x => x.id === v.volumeId)!;
        (target as unknown as Record<string, unknown>)[volumeFields[change.field]] = change.value;
      }
      if (c && workspace) {
        const chapter = workspace.volumes.flatMap(v => v.chapters).find(x => x.id === c.planId)!;
        if (chapterFields[change.field]) (chapter as unknown as Record<string, unknown>)[chapterFields[change.field]] = change.value;
        if (change.field === "title" || change.field === "summary") await tx.chapter.update({where: {id: c.chapterId}, data: change.field === "title" ? {title: String(change.value)} : {expectation: String(change.value)}});
        if (change.field === "characterNodeIds") chapter.plannedCharacterIds = effective.chapters.find(x => x.nodeId === c.nodeId)!.characterNodeIds.map(id => state.mapping.characters.find(x => x.nodeId === id)!.characterId);
      }
      const characterFields: Record<string,string> = {name: "name", role: "role", goal: "outerGoal", secret: "secret", arcDirection: "development"};
      if (character && characterFields[change.field]) await tx.character.update({where: {id: character.characterId}, data: {[characterFields[change.field]]: change.value}});
      if (change.nodeId === effective.story.nodeId) {
        const storyFields: Record<string,string> = {title: "title", tone: "styleTone", targetAudience: "targetAudience"};
        if (storyFields[change.field]) await tx.novel.update({where: {id: b.novelId}, data: {[storyFields[change.field]]: change.value}});
        if (["premise", "synopsis"].includes(change.field)) await tx.novel.update({where: {id: b.novelId}, data: {description: effective.story.synopsis || effective.story.premise}});
      }
    }
    if (workspace) {
      if (patch.changes.some(c => ["characterNodeIds", "appearanceNodeIds"].includes(c.field) && "value" in c)) {
        for (const mapped of state.mapping.chapters) {
          const source = effective.chapters.find(c => c.nodeId === mapped.nodeId)!;
          const cast = effective.characters.filter(c => source.characterNodeIds.includes(c.nodeId) || c.appearanceNodeIds.includes(source.nodeId));
          workspace.volumes.flatMap(v => v.chapters).find(c => c.id === mapped.planId)!.plannedCharacterIds = cast.map(c => state.mapping.characters.find(m => m.nodeId === c.nodeId)!.characterId);
        }
      }
      const reconcile = (existing: string[], nodeIds: string[]) => [
        ...existing.filter(ref => !state.mapping.payoffs.some(p => ref.includes(`[${p.ledgerKey}]`))),
        ...nodeIds.map(id => `计划：${effective.payoffs.find(p => p.nodeId === id)!.title} [${state.mapping.payoffs.find(p => p.nodeId === id)!.ledgerKey}]`),
      ];
      for (const volume of workspace.volumes) {
        const sourceChapterIds = state.mapping.chapters.filter(c => c.volumeId === volume.id).map(c => c.nodeId);
        volume.openPayoffs = reconcile(volume.openPayoffs, effective.payoffs.filter(p => [...p.setupChapterNodeIds, ...p.payoffChapterNodeIds].some(id => sourceChapterIds.includes(id))).map(p => p.nodeId));
        for (const mapped of state.mapping.chapters.filter(c => c.volumeId === volume.id)) {
          const chapter = volume.chapters.find(c => c.id === mapped.planId)!;
          chapter.payoffRefs = reconcile(chapter.payoffRefs, effective.chapters.find(c => c.nodeId === mapped.nodeId)!.payoffNodeIds);
        }
      }
      workspace = buildVolumeWorkspaceDocument(workspace);
      if (state.baseline) await invalidateChangedPageContracts(tx, b.novelId, state.baseline, workspace);
      await persistActiveVolumeWorkspace(tx, b.novelId, workspace, workspace.activeVersionId);
      if (workspace.activeVersionId) await tx.volumePlanVersion.update({where: {id: workspace.activeVersionId}, data: {contentJson: JSON.stringify(workspace)}});
    }
    return {bindingId: b.id, policyVersion: patch.expectedPolicyVersion+1, policy};
  }
}
