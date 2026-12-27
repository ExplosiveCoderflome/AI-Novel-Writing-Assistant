import { characterAliases } from "@ai-novel/shared/characters";
import type { ThreeLayerChapterChangeImpactReport } from "@ai-novel/shared/types/novel/storyReadScope";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { analyzeThreeLayerChapterImpact } from "./changeImpactAnalyzer";

export interface HistoricalChapterManualEditImpactResult {
  isHistoricalChapter: boolean;
  triggered: boolean;
  report: ThreeLayerChapterChangeImpactReport | null;
}

const MAX_DERIVED_FACT_TERMS = 12;
const MAX_DERIVED_CHARACTER_NAMES = 10;

function extractQuotedPhrases(text: string): string[] {
  const results: string[] = [];
  const pattern = /[《「『“"]([^》」』”"]{2,18})[》」』”"]/g;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    if (match[1]?.trim()) {
      results.push(match[1].trim());
    }
    match = pattern.exec(text);
  }
  return results;
}

function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function computeChangedSegments(previousContent: string, nextContent: string): {
  removedText: string;
  addedText: string;
} {
  const prevParagraphs = splitParagraphs(previousContent);
  const nextParagraphs = splitParagraphs(nextContent);

  let prefix = 0;
  while (
    prefix < prevParagraphs.length
    && prefix < nextParagraphs.length
    && prevParagraphs[prefix] === nextParagraphs[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < prevParagraphs.length - prefix
    && suffix < nextParagraphs.length - prefix
    && prevParagraphs[prevParagraphs.length - 1 - suffix] === nextParagraphs[nextParagraphs.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  return {
    removedText: prevParagraphs.slice(prefix, prevParagraphs.length - suffix).join("\n"),
    addedText: nextParagraphs.slice(prefix, nextParagraphs.length - suffix).join("\n"),
  };
}

function extractDistinctiveChangedTokens(removedText: string, nextContent: string): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const clauses = removedText
    .split(/[，。！？；：、,.!?;:\s]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2 && part.length <= 12);

  for (const clause of clauses) {
    if (seen.has(clause)) continue;
    if (!nextContent.includes(clause)) {
      seen.add(clause);
      tokens.push(clause);
    }
    if (tokens.length >= MAX_DERIVED_FACT_TERMS) break;
  }
  return tokens;
}

/**
 * On-demand three-layer change impact analysis for manual saves of historical
 * (non-final) chapters (P0-3 / F4).
 *
 * Strictly read-only: NEVER writes to any chapter or table.
 */
export async function analyzeHistoricalChapterManualEditImpact(input: {
  novelId: string;
  chapterId: string;
  previousContent: string;
  nextContent: string;
  changeKind?: "edit" | "delete" | "reorder" | "rename" | "undo";
  changedFactTerms?: string[];
  affectedCharacterNames?: string[];
}): Promise<HistoricalChapterManualEditImpactResult> {
  const chapter = await prisma.chapter.findFirst({
    where: { id: input.chapterId, novelId: input.novelId },
    select: { id: true, order: true, title: true },
  });
  if (!chapter) {
    throw new AppError("章节不存在。", 404, { uiMessage: { key: "serviceErrors:chapterNotFound" } });
  }

  const downstreamCount = await prisma.chapter.count({
    where: { novelId: input.novelId, order: { gt: chapter.order } },
  });
  if (downstreamCount === 0) {
    return {
      isHistoricalChapter: false,
      triggered: false,
      report: null,
    };
  }

  if (input.previousContent.replace(/\r\n/g, "\n").trim() === input.nextContent.replace(/\r\n/g, "\n").trim()) {
    return {
      isHistoricalChapter: true,
      triggered: false,
      report: null,
    };
  }

  const [characters, payoffs, resources] = await Promise.all([
    typeof prisma.character?.findMany === "function"
      ? prisma.character.findMany({
        where: { novelId: input.novelId },
        select: { name: true, aliasesJson: true },
      })
      : Promise.resolve([]),
    typeof prisma.payoffLedgerItem?.findMany === "function"
      ? prisma.payoffLedgerItem.findMany({
        where: { novelId: input.novelId },
        select: { title: true },
      })
      : Promise.resolve([]),
    typeof prisma.characterResourceLedgerItem?.findMany === "function"
      ? prisma.characterResourceLedgerItem.findMany({
        where: { novelId: input.novelId },
        select: { name: true },
      })
      : Promise.resolve([]),
  ]);

  const { removedText, addedText } = computeChangedSegments(input.previousContent, input.nextContent);
  const changedWindow = `${removedText}\n${addedText}`;

  const factTermSet = new Set<string>();
  const addFactTerm = (raw: string | null | undefined) => {
    const trimmed = (raw ?? "").trim();
    if (trimmed.length < 2 || factTermSet.size >= MAX_DERIVED_FACT_TERMS) return;
    factTermSet.add(trimmed);
  };

  for (const term of input.changedFactTerms ?? []) {
    addFactTerm(term);
  }
  const registeredAnchors = [
    ...payoffs.map((item: { title: string }) => item.title),
    ...resources.map((item: { name: string }) => item.name),
    ...extractQuotedPhrases(input.previousContent),
  ];
  for (const anchor of registeredAnchors) {
    const trimmed = (anchor ?? "").trim();
    if (trimmed.length < 2) continue;
    const wasInPrev = input.previousContent.includes(trimmed);
    const touchedInRemoved = removedText.includes(trimmed);
    const missingInNext = !input.nextContent.includes(trimmed);
    if (wasInPrev && (touchedInRemoved || missingInNext)) {
      addFactTerm(trimmed);
    }
  }
  for (const token of extractDistinctiveChangedTokens(removedText, input.nextContent)) {
    addFactTerm(token);
  }

  const characterNameSet = new Set<string>();
  const addCharacterName = (raw: string | null | undefined) => {
    const trimmed = (raw ?? "").trim();
    if (trimmed.length < 1 || characterNameSet.size >= MAX_DERIVED_CHARACTER_NAMES) return;
    characterNameSet.add(trimmed);
  };
  for (const name of input.affectedCharacterNames ?? []) {
    addCharacterName(name);
  }
  const allCharacterNames = characters.flatMap((ch: { name: string; aliasesJson: string | null }) => [ch.name, ...characterAliases(ch)]);
  for (const name of allCharacterNames) {
    const trimmed = name.trim();
    if (trimmed.length >= 1 && changedWindow.includes(trimmed)) {
      addCharacterName(trimmed);
    }
  }
  if (characterNameSet.size === 0) {
    for (const name of allCharacterNames) {
      const trimmed = name.trim();
      if (trimmed.length >= 1 && (input.previousContent.includes(trimmed) || input.nextContent.includes(trimmed))) {
        addCharacterName(trimmed);
      }
    }
  }

  const report = await analyzeThreeLayerChapterImpact({
    novelId: input.novelId,
    sourceChapterId: chapter.id,
    sourceChapterOrder: chapter.order,
    previousContent: input.previousContent,
    nextContent: input.nextContent,
    changeKind: input.changeKind ?? "edit",
    changedFactTerms: Array.from(factTermSet),
    affectedCharacterNames: Array.from(characterNameSet),
  });

  return {
    isHistoricalChapter: true,
    triggered: true,
    report,
  };
}
