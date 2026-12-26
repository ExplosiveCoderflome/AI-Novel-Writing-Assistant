import type {
  BookEditCharacterField,
  BookEditContractField,
  BookEditVolumeField,
  BookEditWorldField,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { formatBookEditCrossStageLines } from "../executors/worldCrossStageContext";
import {
  formatPayoffLedgerBeforeSummary,
  formatResourceLedgerBeforeSummary,
} from "../executors/ledgerExecutors";
import {
  CHARACTER_FIELD_LABELS,
  CONTRACT_FIELD_LABELS,
  VOLUME_FIELD_LABELS,
  WORLD_FIELD_LABELS,
} from "../snapshotFormatters";
import type { BookEditSnapshot } from "./contracts";

function clip(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
}

export interface BookEditSnapshotContextFilter {
  includedSections?: readonly string[];
  chapterRange?: { from?: number | null; to?: number | null } | null;
}

export function renderBookEditSnapshotText(
  snapshot: BookEditSnapshot,
  contextFilter?: BookEditSnapshotContextFilter,
): string {
  const isEn = snapshot.writingLanguage === "en";
  const sectionSet = contextFilter?.includedSections
    ? new Set(contextFilter.includedSections)
    : null;
  const hasSection = (key: string) => (sectionSet ? sectionSet.has(key) : true);
  const rangeFrom = contextFilter?.chapterRange?.from ?? null;
  const rangeTo = contextFilter?.chapterRange?.to ?? null;
  const matchesChapterRange = (chapterOrder: number) => {
    if (rangeFrom != null && chapterOrder < rangeFrom) return false;
    if (rangeTo != null && chapterOrder > rangeTo) return false;
    return true;
  };
  const sections: string[] = [
    isEn
      ? `Book: ${snapshot.title} (language=${snapshot.writingLanguage}, targetChapters=${snapshot.estimatedChapterCount ?? "unset"}, writtenChapters=${snapshot.writtenChapters.length})`
      : `作品：《${snapshot.title}》（创作语言：简体中文，预计总章数：${snapshot.estimatedChapterCount ?? "未设"}，已写正文章数：${snapshot.writtenChapters.length}）`,
    snapshot.description ? (isEn ? `Premise: ${clip(snapshot.description, 400)}` : `故事简介：${clip(snapshot.description, 400)}`) : "",
  ];

  if (hasSection("book_contract") && snapshot.bookContract) {
    sections.push(
      isEn ? "Book Contract:" : "书级创作约定：",
      ...(Object.entries(snapshot.bookContract) as Array<[BookEditContractField, string]>)
        .filter(([, v]) => v.trim().length > 0)
        .map(([k, v]) => (isEn ? `- ${k}: ${clip(v, 220)}` : `- ${CONTRACT_FIELD_LABELS[k]}（${k}）：${clip(v, 220)}`)),
    );
  }
  if (hasSection("book_contract")) {
    const crossStageLines = formatBookEditCrossStageLines(snapshot.crossStageContext, isEn);
    if (crossStageLines.length > 0) {
      sections.push(...crossStageLines);
    }
    const existingRedLinesText = snapshot.bookContract?.absoluteRedLines ?? "";
    const extraHardForbiddenRules = (snapshot.unifiedHardForbiddenRules ?? [])
      .filter((rule) => rule.trim().length > 0 && !existingRedLinesText.includes(rule.trim()));
    if (extraHardForbiddenRules.length > 0) {
      sections.push(
        isEn
          ? `Unified Hard Forbidden Rules (must never be violated): ${clip(extraHardForbiddenRules.join("; "), 320)}`
          : `统一硬性创作禁区（所有改书方案严禁突破）：${clip(extraHardForbiddenRules.join("；"), 320)}`,
      );
    }
  }

  if (hasSection("world") && snapshot.world) {
    const worldDetails = (Object.entries(snapshot.world.fields) as Array<[BookEditWorldField, string]>)
      .filter(([, v]) => v.trim().length > 0)
      .map(([k, v]) => (isEn ? `${k}=${clip(v, 140)}` : `${WORLD_FIELD_LABELS[k]}：${clip(v, 140)}`))
      .join("｜");
    sections.push(
      isEn ? "Book World Setting:" : "本书世界观设定：",
      `- [worldId=${snapshot.world.id}] ${snapshot.world.name}：${worldDetails || (isEn ? "not yet detailed" : "暂未细化")}`,
    );
    if (snapshot.world.forces.length > 0) {
      sections.push(
        isEn ? "World Forces / Organizations (editable via world_force):" : "世界观已有势力与组织（可通过 world_force 新增或修改）：",
        ...snapshot.world.forces.slice(0, 20).map(force => {
          const extras = [
            force.type && (isEn ? `type=${force.type}` : `类型：${force.type}`),
            force.summary && (isEn ? `summary=${clip(force.summary, 90)}` : `简介：${clip(force.summary, 90)}`),
            force.pressure && (isEn ? `pressure=${clip(force.pressure, 70)}` : `施压方式：${clip(force.pressure, 70)}`),
            force.leader && (isEn ? `leader=${force.leader}` : `首领：${force.leader}`),
          ].filter(Boolean).join("｜");
          return `- [forceId=${force.id}, worldId=${snapshot.world!.id}] ${force.name}：${extras || (isEn ? "no details yet" : "暂未细化")}`;
        }),
      );
    } else {
      sections.push(
        isEn
          ? `World Forces / Organizations: none yet (you can add new forces via world_force with worldId=${snapshot.world.id}).`
          : `世界观已有势力与组织：暂无（可使用 world_force 搭配 worldId=${snapshot.world.id} 新增势力）。`,
      );
    }
  }

  if (hasSection("directives") && snapshot.directives.length > 0) {
    sections.push(
      isEn ? "Saved Steering Directives:" : "已保存的后续创作纠偏指令：",
      ...snapshot.directives.map(d => (
        isEn
          ? `- [directiveId=${d.id}, scope=${d.scope}, enabled=${d.enabled}] ${d.title}: ${clip(d.content, 200)}`
          : `- [directiveId=${d.id}, 生效=${d.enabled ? "是" : "否"}] ${d.title}：${clip(d.content, 200)}`
      )),
    );
  }

  if (hasSection("characters") && snapshot.characters.length > 0) {
    sections.push(
      isEn ? "Characters:" : "角色档案：",
      ...snapshot.characters.slice(0, 24).map(c => {
        const details = (Object.entries(c.fields) as Array<[BookEditCharacterField, string]>)
          .filter(([k, v]) => Boolean(v.trim()) && ["role", "castRole", "gender", "relationToProtagonist", "storyFunction", "personality", "outerGoal", "currentGoal", "secret", "moralLine", "voiceTexture"].includes(k))
          .map(([k, v]) => (isEn ? `${k}=${clip(v, 80)}` : `${CHARACTER_FIELD_LABELS[k]}：${clip(v, 80)}`))
          .join("｜");
        return `- [characterId=${c.id}] ${c.name}：${details}`;
      }),
    );
  }

  if (hasSection("characters") && snapshot.characterRelations && snapshot.characterRelations.length > 0) {
    sections.push(
      isEn ? "Character Relations (editable via character_relation):" : "角色关系档案（可通过 character_relation 新增或调整）：",
      ...snapshot.characterRelations.slice(0, 20).map(rel => {
        const extras = [
          rel.surfaceRelation && (isEn ? `surface=${clip(rel.surfaceRelation, 70)}` : `表面关系：${clip(rel.surfaceRelation, 70)}`),
          rel.dynamicLabel && (isEn ? `dynamic=${rel.dynamicLabel}` : `关系定位：${rel.dynamicLabel}`),
          rel.hiddenTension && (isEn ? `tension=${clip(rel.hiddenTension, 80)}` : `暗流张力：${clip(rel.hiddenTension, 80)}`),
          rel.nextTurnPoint && (isEn ? `nextTurn=${clip(rel.nextTurnPoint, 80)}` : `下个转折：${clip(rel.nextTurnPoint, 80)}`),
        ].filter(Boolean).join("｜");
        return `- [relationId=${rel.id}, sourceCharacterId=${rel.sourceCharacterId}, targetCharacterId=${rel.targetCharacterId}] ${rel.sourceCharacterName} ↔ ${rel.targetCharacterName}：${extras}`;
      }),
    );
  }

  if (hasSection("volumes") && snapshot.volumes.length > 0) {
    sections.push(
      isEn ? "Volumes:" : "分卷大纲：",
      ...snapshot.volumes.slice(0, 12).map(v => {
        const details = (Object.entries(v.fields) as Array<[BookEditVolumeField, string]>)
          .filter(([k, val]) => Boolean(val.trim()) && ["summary", "mainPromise", "climax", "protagonistChange"].includes(k))
          .map(([k, val]) => (isEn ? `${k}=${clip(val, 120)}` : `${VOLUME_FIELD_LABELS[k]}：${clip(val, 120)}`))
          .join("｜");
        return `- [volumeId=${v.id}, 第 ${v.order} 卷] ${v.title}：${details || (isEn ? "not yet detailed" : "暂未细化")}`;
      }),
    );
  }

  if (hasSection("chapter_plans") && snapshot.chapterPlans.length > 0) {
    const filteredPlans = snapshot.chapterPlans.filter(p => matchesChapterRange(p.chapterOrder));
    const unwritten = filteredPlans.filter(p => !p.hasWrittenProse).slice(0, 25);
    const writtenPlans = filteredPlans.filter(p => p.hasWrittenProse).slice(-12);
    if (writtenPlans.length > 0) {
      sections.push(
        isEn
          ? "Already-written chapters (prose protected; chapter_plan can revise unlocked planning fields only with the author's explicit request; record affected text in writtenChapterImpacts):"
          : "已写章节（正文受保护。作者明确要求修改章纲时可调整未锁定字段，同时在 writtenChapterImpacts 说明需核对的正文）：",
        ...writtenPlans.map(p => {
          const locked = snapshot.preservedChapterFields?.[p.planId] ?? [];
          const suffix = locked.length ? `, lockedFields=[${locked.join(",")}]` : "";
          return `- [planId=${p.planId}, volumeId=${p.volumeId}, chapterId=${p.linkedChapterId ?? "unknown"}, 第 ${p.chapterOrder} 章, hasWrittenProse=true${suffix}] ${p.fields.title}：${clip(p.fields.summary, 100)}`;
        }),
      );
    }
    if (unwritten.length > 0) {
      sections.push(
        snapshot.hasOutlineBinding
          ? (isEn
            ? "Unwritten Chapter Plans (OUTLINE-BOUND BOOK: chapter slots and lockedFields are protected by the source outline—do NOT emit chapter_plan_structure, do NOT edit any lockedFields listed on a chapter, and do NOT emit outline_range_replan across chapters with lockedFields; direct the author to the Outline workspace to edit locked titles/summaries, while you may still emit chapter_plan edits on unlocked fields such as taskSheet or mustAvoid):"
            : "未写章节大纲（本书由独立大纲开书并受槽位与保留字段保护：禁止输出 chapter_plan_structure 增删章，禁止修改各章标注的 lockedFields 锁定字段，也禁止对含锁定字段的章节输出 outline_range_replan；若作者想改被锁定的章名/摘要，请引导其前往「独立大纲」页修改，本助手可直接修改未锁定的 taskSheet 任务单与 mustAvoid 避坑要求）：")
          : (isEn
            ? "Unwritten Chapter Plans (single-chapter edits: chapter_plan; insert/remove: chapter_plan_structure; multi-chapter arc replan: outline_range_replan):"
            : "未写章节大纲（未写，单章修改请用 chapter_plan，增删章请用 chapter_plan_structure，整段多章重排请用 outline_range_replan）："),
        ...unwritten.map(p => {
          const locked = snapshot.preservedChapterFields?.[p.planId] ?? [];
          const extras = [
            p.fields.summary && `${isEn ? "summary" : "摘要"}：${clip(p.fields.summary, 120)}`,
            p.fields.purpose && `${isEn ? "purpose" : "作用"}：${clip(p.fields.purpose, 80)}`,
            p.fields.taskSheet && `${isEn ? "taskSheet" : "任务单"}：${clip(p.fields.taskSheet, 120)}`,
          ].filter(Boolean).join("｜");
          const lockedSuffix = locked.length > 0 ? `, lockedFields=[${locked.join(",")}]` : "";
          return `- [planId=${p.planId}, volumeId=${p.volumeId}, 第 ${p.chapterOrder} 章, hasWrittenProse=false${lockedSuffix}] ${p.fields.title}：${extras}`;
        }),
      );
    }
  } else if (hasSection("chapter_plans") && snapshot.writtenChapters.length > 0) {
    const filteredWritten = snapshot.writtenChapters.filter(ch => matchesChapterRange(ch.order));
    if (filteredWritten.length > 0) {
      sections.push(
        isEn ? "Written Chapters (PROTECTED):" : "已写正文（受保护）：",
        ...filteredWritten.slice(-15).map(ch => `- [chapterId=${ch.chapterId}, 第 ${ch.order} 章] ${ch.title}（${ch.wordCount} 字）`),
      );
    }
  }

  if (hasSection("ledgers") && snapshot.payoffs && snapshot.payoffs.length > 0) {
    const shownPayoffs = snapshot.payoffs.slice(0, 32);
    const totalPayoffs = snapshot.totalPayoffCount ?? snapshot.payoffs.length;
    const payoffHeader = totalPayoffs > shownPayoffs.length
      ? (isEn
        ? `Foreshadowing & Payoff Ledger (showing latest ${shownPayoffs.length} of ${totalPayoffs}; editable via payoff_ledger):`
        : `伏笔与回收台账（共 ${totalPayoffs} 条，当前展示最新 ${shownPayoffs.length} 条；可通过 payoff_ledger 新增或更新）：`)
      : (isEn
        ? "Foreshadowing & Payoff Ledger (editable via payoff_ledger):"
        : "伏笔与回收台账（可通过 payoff_ledger 新增或更新）：");
    sections.push(
      payoffHeader,
      ...shownPayoffs.map(item =>
        `- [ledgerId=${item.id}] ${item.title}：${clip(formatPayoffLedgerBeforeSummary(item), 150)}`,
      ),
    );
  }

  if (hasSection("ledgers") && snapshot.resources && snapshot.resources.length > 0) {
    const shownResources = snapshot.resources.slice(0, 32);
    const totalResources = snapshot.totalResourceCount ?? snapshot.resources.length;
    const resourceHeader = totalResources > shownResources.length
      ? (isEn
        ? `Key Items & Resources Ledger (showing latest ${shownResources.length} of ${totalResources}; editable via resource_ledger):`
        : `关键道具与资源台账（共 ${totalResources} 条，当前展示最新 ${shownResources.length} 条；可通过 resource_ledger 新增或更新）：`)
      : (isEn
        ? "Key Items & Resources Ledger (editable via resource_ledger):"
        : "关键道具与资源台账（可通过 resource_ledger 新增或更新）：");
    sections.push(
      resourceHeader,
      ...shownResources.map(item =>
        `- [resourceId=${item.id}] ${item.name}：${clip(formatResourceLedgerBeforeSummary(item), 150)}`,
      ),
    );
  }

  return sections.filter(Boolean).join("\n");
}
