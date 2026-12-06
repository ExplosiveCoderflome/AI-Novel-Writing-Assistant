import type { PrismaClient } from "@prisma/client";
import { chapterParagraphs } from "@ai-novel/shared/types/chapterEditor/document";
import type { BookEditInspectedSource } from "@ai-novel/shared/types/director/bookEditAgent";
import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { ragConfig } from "../../../config/rag";
import { prisma } from "../../../db/prisma";
import type { BookEditResearchToolCall } from "../../../prompting/prompts/novel/director/bookEditResearch.prompt";
import { ragServices } from "../../../services/rag";
import { readDirectorLedgers } from "../workspace/ledgers";

const MAX_PROSE_CHARS_PER_CHAPTER = 2600;
const MAX_TOTAL_RESEARCH_CHARS = 10000;

export interface BookEditResearchExecutionResult {
  contextText: string;
  sources: BookEditInspectedSource[];
}

export interface BookEditResearchDeps {
  db?: PrismaClient;
  readLedgers?: typeof readDirectorLedgers;
  searchRag?: (novelId: string, query: string) => Promise<Array<{ ownerType: string; content: string; score?: number }>>;
}

const PAYOFF_STATUS_ZH: Record<string, string> = {
  planned: "已规划",
  setup: "已埋设",
  planted: "已埋设",
  active: "推进中",
  pending_payoff: "待回收",
  overdue: "已逾期",
  paid_off: "已兑现",
  resolved: "已兑现",
  failed: "已失效",
};

const PAYOFF_STATUS_EN: Record<string, string> = {
  planned: "Planned",
  setup: "Planted",
  planted: "Planted",
  active: "Active",
  pending_payoff: "Pending payoff",
  overdue: "Overdue",
  paid_off: "Paid off",
  resolved: "Resolved",
  failed: "Dropped",
};

const RESOURCE_STATUS_ZH: Record<string, string> = {
  held: "持有中",
  active: "使用中",
  hidden: "隐秘未公开",
  lost: "已遗失",
  consumed: "已消耗",
  destroyed: "已损毁",
  transferred: "已转手",
  damaged: "已破损",
  unknown: "状态待核实",
};

const RESOURCE_STATUS_EN: Record<string, string> = {
  held: "Held",
  active: "Active",
  hidden: "Hidden / secret",
  lost: "Lost",
  consumed: "Consumed",
  destroyed: "Destroyed",
  transferred: "Transferred",
  damaged: "Damaged",
  unknown: "Unverified",
};

function formatPayoffStatus(status: string, isEn: boolean): string {
  const map = isEn ? PAYOFF_STATUS_EN : PAYOFF_STATUS_ZH;
  return map[status] ?? status;
}

function formatResourceStatus(status: string, isEn: boolean): string {
  const map = isEn ? RESOURCE_STATUS_EN : RESOURCE_STATUS_ZH;
  return map[status] ?? status;
}

function clipText(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen)}…`;
}

function extractFocusTerms(text?: string): string[] {
  if (!text?.trim()) return [];
  return text
    .split(/[\s,，、;；。！？!?:：/（）()「」『』""''-]+/g)
    .map(token => token.trim())
    .filter(token => token.length >= 2)
    .slice(0, 8);
}

function selectChapterExcerpt(content: string, focus?: string): { excerpt: string; truncated: boolean } {
  const cleaned = content.trim();
  if (cleaned.length <= MAX_PROSE_CHARS_PER_CHAPTER) {
    return { excerpt: cleaned, truncated: false };
  }
  const paragraphs = chapterParagraphs(cleaned).filter(p => p.text.trim().length > 0);
  const terms = extractFocusTerms(focus);
  if (terms.length > 0) {
    const scored = paragraphs.map(p => ({
      ...p,
      hits: terms.reduce((acc, term) => acc + (p.text.includes(term) ? 1 : 0), 0),
    }));
    const matched = scored.filter(p => p.hits > 0).sort((a, b) => b.hits - a.hits || a.index - b.index);
    if (matched.length > 0) {
      const picked: Array<{ index: number; text: string }> = [];
      let total = 0;
      for (const item of matched) {
        const line = `[第${item.index}段] ${item.text.trim()}`;
        if (total + line.length > MAX_PROSE_CHARS_PER_CHAPTER && picked.length > 0) break;
        picked.push({ index: item.index, text: line });
        total += line.length + 2;
      }
      picked.sort((a, b) => a.index - b.index);
      return { excerpt: picked.map(p => p.text).join("\n\n"), truncated: true };
    }
  }
  const headLen = Math.floor(MAX_PROSE_CHARS_PER_CHAPTER * 0.65);
  const tailLen = MAX_PROSE_CHARS_PER_CHAPTER - headLen;
  return {
    excerpt: `${cleaned.slice(0, headLen)}\n\n…（中段已省略）…\n\n${cleaned.slice(-tailLen)}`,
    truncated: true,
  };
}

async function runReadChapterProse(
  novelId: string,
  call: Extract<BookEditResearchToolCall, { tool: "read_chapter_prose" }>,
  writingLanguage: WritingLanguage,
  db: PrismaClient,
): Promise<{ block: string; sources: BookEditInspectedSource[] }> {
  const uniqueOrders = Array.from(new Set(call.chapterOrders)).slice(0, 3);
  const chapters = await db.chapter.findMany({
    where: { novelId, order: { in: uniqueOrders } },
    orderBy: { order: "asc" },
    select: { id: true, order: true, title: true, content: true },
  });
  const written = chapters.filter(ch => Boolean(ch.content?.trim()));
  if (written.length === 0) {
    return { block: "", sources: [] };
  }
  const isEn = writingLanguage === "en";
  const blocks: string[] = [];
  const sources: BookEditInspectedSource[] = [];

  for (const ch of written) {
    const content = ch.content!.trim();
    const charCount = Array.from(content).length;
    const { excerpt, truncated } = selectChapterExcerpt(content, call.focus);
    blocks.push(
      isEn
        ? `[Chapter ${ch.order} "${ch.title}" (${charCount} chars${truncated ? ", focused excerpt" : ""})]\n${excerpt}`
        : `【第 ${ch.order} 章《${ch.title}》正文（共 ${charCount} 字${truncated ? "，已按关注点摘录" : ""}）】\n${excerpt}`,
    );
    sources.push({
      tool: "read_chapter_prose",
      label: isEn ? `Chapter ${ch.order} prose` : `第 ${ch.order} 章正文`,
      summary: isEn
        ? `Read Chapter ${ch.order} "${ch.title}" (${charCount} chars)`
        : `查阅第 ${ch.order} 章《${ch.title}》（${charCount} 字）`,
    });
  }

  return { block: blocks.join("\n\n"), sources };
}

async function runReadLedgers(
  novelId: string,
  call: Extract<BookEditResearchToolCall, { tool: "read_foreshadowing_and_resources" }>,
  writingLanguage: WritingLanguage,
  readLedgersFn: typeof readDirectorLedgers,
): Promise<{ block: string; sources: BookEditInspectedSource[] }> {
  const ledgers = await readLedgersFn(novelId);
  const isEn = writingLanguage === "en";
  const filter = call.statusFilter ?? "all";
  const filteredPayoffs = ledgers.payoffs.filter(item => {
    if (filter === "all") return true;
    if (filter === "overdue") return item.currentStatus === "overdue";
    if (filter === "paid_off") return item.currentStatus === "paid_off";
    return item.currentStatus !== "paid_off" && item.currentStatus !== "failed";
  });

  const lines: string[] = [];
  if (filteredPayoffs.length > 0) {
    lines.push(isEn ? "Foreshadowing & Payoff Ledger:" : "伏笔与回收台账：");
    for (const item of filteredPayoffs.slice(0, 18)) {
      const windowLabel = item.targetStartChapterOrder || item.targetEndChapterOrder
        ? `${item.targetStartChapterOrder ?? "?"}-${item.targetEndChapterOrder ?? "?"}`
        : (isEn ? "unset" : "未设窗口");
      const statusLabel = formatPayoffStatus(item.currentStatus, isEn);
      lines.push(
        isEn
          ? `- [${statusLabel}] ${item.title} (window: ${windowLabel}): ${clipText(item.summary, 140)}`
          : `- 【${statusLabel}】${item.title}（计划回收窗口：${windowLabel}）：${clipText(item.summary, 140)}`,
      );
    }
  }
  if (ledgers.resources.length > 0) {
    lines.push(isEn ? "Key Items & Character Resources:" : "关键道具与角色资源台账：");
    for (const res of ledgers.resources.slice(0, 14)) {
      const holder = res.holderCharacterName || res.ownerName || (isEn ? "unassigned" : "未归属");
      const statusLabel = formatResourceStatus(res.status, isEn);
      lines.push(
        isEn
          ? `- ${res.name} (${statusLabel}, holder=${holder}): ${clipText(res.summary ?? "", 120)}`
          : `- ${res.name}（状态：${statusLabel}，持有者：${holder}）：${clipText(res.summary ?? "", 120)}`,
      );
    }
  }

  if (lines.length === 0) {
    return {
      block: isEn ? "Foreshadowing & Resource Ledger: no saved records yet." : "伏笔与道具台账：暂无已保存记录。",
      sources: [{
        tool: "read_foreshadowing_and_resources",
        label: isEn ? "Foreshadowing & items" : "伏笔与道具台账",
        summary: isEn ? "Checked ledger (no saved items yet)" : "已核对台账（当前暂无保存条目）",
      }],
    };
  }

  return {
    block: lines.join("\n"),
    sources: [{
      tool: "read_foreshadowing_and_resources",
      label: isEn ? "Foreshadowing & items" : "伏笔与道具台账",
      summary: isEn
        ? `Inspected ${filteredPayoffs.length} payoff(s) and ${ledgers.resources.length} resource(s)`
        : `查阅 ${filteredPayoffs.length} 条伏笔记录与 ${ledgers.resources.length} 项道具资源`,
    }],
  };
}

async function runReadCharacterRelations(
  novelId: string,
  call: Extract<BookEditResearchToolCall, { tool: "read_character_relations" }>,
  writingLanguage: WritingLanguage,
  db: PrismaClient,
): Promise<{ block: string; sources: BookEditInspectedSource[] }> {
  const relations = await db.characterRelation.findMany({
    where: { novelId },
    include: {
      sourceCharacter: { select: { name: true } },
      targetCharacter: { select: { name: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
  const filterNames = new Set((call.characterNames ?? []).map(n => n.trim()).filter(Boolean));
  const matched = filterNames.size > 0
    ? relations.filter(rel =>
      filterNames.has(rel.sourceCharacter.name.trim()) || filterNames.has(rel.targetCharacter.name.trim()),
    )
    : relations;
  const list = (matched.length > 0 ? matched : relations).slice(0, 20);
  const isEn = writingLanguage === "en";

  if (list.length === 0) {
    return {
      block: isEn ? "Character Relations: none recorded yet." : "角色关系网络：暂无已记录关系。",
      sources: [{
        tool: "read_character_relations",
        label: isEn ? "Character relations" : "角色关系网",
        summary: isEn ? "Checked relations (none saved yet)" : "已核对角色关系网（当前暂无记录）",
      }],
    };
  }

  const lines = [
    isEn ? "Character Relationship Network:" : "角色关系网络：",
    ...list.map(rel => {
      const parts = [
        rel.surfaceRelation && (isEn ? `surface=${rel.surfaceRelation}` : `表面关系：${rel.surfaceRelation}`),
        rel.hiddenTension && (isEn ? `tension=${clipText(rel.hiddenTension, 90)}` : `暗流张力：${clipText(rel.hiddenTension, 90)}`),
        rel.conflictSource && (isEn ? `conflict=${clipText(rel.conflictSource, 80)}` : `冲突根源：${clipText(rel.conflictSource, 80)}`),
        rel.secretAsymmetry && (isEn ? `asymmetry=${clipText(rel.secretAsymmetry, 80)}` : `信息差：${clipText(rel.secretAsymmetry, 80)}`),
        rel.dynamicLabel && (isEn ? `dynamic=${rel.dynamicLabel}` : `关系定位：${rel.dynamicLabel}`),
        rel.nextTurnPoint && (isEn ? `nextTurn=${clipText(rel.nextTurnPoint, 80)}` : `下个转折：${clipText(rel.nextTurnPoint, 80)}`),
      ].filter(Boolean).join("｜");
      return `- ${rel.sourceCharacter.name} ↔ ${rel.targetCharacter.name}：${parts || (isEn ? "connected" : "存在关联")}`;
    }),
  ];

  return {
    block: lines.join("\n"),
    sources: [{
      tool: "read_character_relations",
      label: isEn ? "Character relations" : "角色关系网",
      summary: isEn
        ? `Inspected ${list.length} character relationship(s)`
        : `查阅 ${list.length} 条角色关系与张力记录`,
    }],
  };
}

async function runSearchBookMemory(
  novelId: string,
  call: Extract<BookEditResearchToolCall, { tool: "search_book_memory" }>,
  writingLanguage: WritingLanguage,
  db: PrismaClient,
  searchRagFn: NonNullable<BookEditResearchDeps["searchRag"]>,
): Promise<{ block: string; sources: BookEditInspectedSource[] }> {
  const isEn = writingLanguage === "en";
  const hits: string[] = [];

  try {
    const ragChunks = await searchRagFn(novelId, call.query);
    for (const chunk of ragChunks.slice(0, 4)) {
      hits.push(`- [${chunk.ownerType}] ${clipText(chunk.content, 260)}`);
    }
  } catch {
    // Fall back gracefully to direct chapter scan when RAG is unavailable.
  }

  if (hits.length === 0) {
    const terms = extractFocusTerms(call.query);
    const chapters = await db.chapter.findMany({
      where: { novelId, content: { not: null } },
      orderBy: { order: "asc" },
      select: { order: true, title: true, content: true },
    });
    for (const ch of chapters) {
      if (!ch.content?.trim()) continue;
      const paragraphs = chapterParagraphs(ch.content).filter(p => p.text.trim().length > 0);
      for (const para of paragraphs) {
        const matched = terms.length > 0
          ? terms.some(term => para.text.includes(term))
          : para.text.includes(call.query.trim());
        if (matched) {
          hits.push(
            isEn
              ? `- [Ch ${ch.order} "${ch.title}" ¶${para.index}] ${clipText(para.text, 240)}`
              : `- 【第 ${ch.order} 章《${ch.title}》第 ${para.index} 段】${clipText(para.text, 240)}`,
          );
          if (hits.length >= 6) break;
        }
      }
      if (hits.length >= 6) break;
    }
  }

  if (hits.length === 0) {
    return {
      block: isEn
        ? `Book Search ("${call.query}"): no direct matches found.`
        : `全书检索（「${call.query}」）：未检索到直接命中片段。`,
      sources: [{
        tool: "search_book_memory",
        label: isEn ? `Search: ${clipText(call.query, 24)}` : `检索「${clipText(call.query, 18)}」`,
        summary: isEn ? "No matching passages found" : "未命中直接相关正文片段",
      }],
    };
  }

  return {
    block: [
      isEn ? `Book Search Results ("${call.query}"):` : `全书检索结果（「${call.query}」）：`,
      ...hits,
    ].join("\n"),
    sources: [{
      tool: "search_book_memory",
      label: isEn ? `Search: ${clipText(call.query, 24)}` : `检索「${clipText(call.query, 18)}」`,
      summary: isEn ? `Found ${hits.length} relevant excerpt(s)` : `命中 ${hits.length} 处相关线索片段`,
    }],
  };
}

export async function executeBookEditResearchTools(
  novelId: string,
  toolCalls: readonly BookEditResearchToolCall[],
  writingLanguage: WritingLanguage = "zh-CN",
  deps: BookEditResearchDeps = {},
): Promise<BookEditResearchExecutionResult> {
  if (toolCalls.length === 0) {
    return { contextText: "", sources: [] };
  }

  const db = deps.db ?? prisma;
  const readLedgersFn = deps.readLedgers ?? readDirectorLedgers;
  const searchRagFn = deps.searchRag ?? (async (targetNovelId: string, query: string) => {
    if (!ragConfig.enabled) return [];
    const chunks = await ragServices.hybridRetrievalService.retrieve(query, {
      novelId: targetNovelId,
      finalTopK: 4,
    });
    return chunks.map(chunk => ({
      ownerType: chunk.ownerType,
      content: chunk.chunkText,
      score: chunk.score,
    }));
  });

  const results = await Promise.all(
    toolCalls.slice(0, 4).map(async call => {
      try {
        switch (call.tool) {
          case "read_chapter_prose":
            return await runReadChapterProse(novelId, call, writingLanguage, db);
          case "read_foreshadowing_and_resources":
            return await runReadLedgers(novelId, call, writingLanguage, readLedgersFn);
          case "read_character_relations":
            return await runReadCharacterRelations(novelId, call, writingLanguage, db);
          case "search_book_memory":
            return await runSearchBookMemory(novelId, call, writingLanguage, db, searchRagFn);
        }
      } catch (error) {
        console.warn("[book-edit-agent] research tool failed:", call.tool, error);
        return { block: "", sources: [] };
      }
    }),
  );

  const blocks = results.map(r => r.block).filter(Boolean);
  const sources = results.flatMap(r => r.sources);
  const combined = blocks.join("\n\n");
  return {
    contextText: combined.length > MAX_TOTAL_RESEARCH_CHARS
      ? `${combined.slice(0, MAX_TOTAL_RESEARCH_CHARS)}\n…`
      : combined,
    sources,
  };
}
