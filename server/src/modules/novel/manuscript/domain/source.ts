import { createHash, randomUUID } from "node:crypto";
import type { ManuscriptEncoding, ManuscriptPartitionUnit, ManuscriptRange } from "@ai-novel/shared";

export const MAX_RAW_BYTES = 20 * 1024 * 1024;
export const MAX_SOURCE_UNITS = 3_000_000;
export const MAX_BODY_UNITS = 3_000;

export function decodeManuscript(raw: Buffer, requested?: ManuscriptEncoding): { text: string; encoding: ManuscriptEncoding } {
  if (raw.byteLength > MAX_RAW_BYTES) throw new Error("MANUSCRIPT_SIZE_LIMIT");
  let encoding = requested;
  let bytes = raw;
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) { encoding = "utf-8"; bytes = raw.subarray(3); }
  else if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) { encoding = "utf-16le"; bytes = raw.subarray(2); }
  else if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) { encoding = "utf-16be"; bytes = raw.subarray(2); }
  encoding ??= "utf-8";
  try {
    const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
    if (text.length > MAX_SOURCE_UNITS) throw new Error("MANUSCRIPT_CHARACTER_LIMIT");
    if (!text.trim()) throw new Error("MANUSCRIPT_EMPTY");
    return { text, encoding };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("MANUSCRIPT_")) throw error;
    throw new Error("ENCODING_CONFIRM_REQUIRED");
  }
}

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validateManuscriptPartition(text: string, units: ManuscriptPartitionUnit[]): { coverageHash: string; bodyUnitCount: number; attachmentUnitCount: number; unresolvedCount: number } {
  if (text.length === 0 || units.length === 0) throw new Error("PARTITION_INCOMPLETE");
  const draftIds = new Set<string>();
  let cursor = 0;
  let bodyUnitCount = 0;
  let attachmentUnitCount = 0;
  let unresolvedCount = 0;
  for (const unit of units) {
    if (!unit || typeof unit !== "object" || !["body", "toc", "front_matter", "back_matter", "other_reviewed"].includes(unit.role)) throw new Error("PARTITION_INVALID_ROLE");
    if (typeof unit.draftId !== "string" || !unit.draftId.trim() || draftIds.has(unit.draftId)) throw new Error("PARTITION_DRAFT_ID_INVALID");
    draftIds.add(unit.draftId);
    if (typeof unit.title !== "string" || unit.title.length > 200 || typeof unit.needsReview !== "boolean") throw new Error("PARTITION_UNIT_INVALID");
    const { start, end } = unit.range;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start !== cursor || end <= start || end > text.length) throw new Error("PARTITION_INCOMPLETE");
    if (start > 0 && isLowSurrogate(text.charCodeAt(start)) && isHighSurrogate(text.charCodeAt(start - 1))) throw new Error("PARTITION_SURROGATE_SPLIT");
    if (end < text.length && isLowSurrogate(text.charCodeAt(end)) && isHighSurrogate(text.charCodeAt(end - 1))) throw new Error("PARTITION_SURROGATE_SPLIT");
    cursor = end;
    if (unit.role === "body") bodyUnitCount++;
    else attachmentUnitCount++;
    if (unit.needsReview) unresolvedCount++;
  }
  if (cursor !== text.length || bodyUnitCount === 0 || bodyUnitCount > MAX_BODY_UNITS) throw new Error("PARTITION_INCOMPLETE");
  const canonical = units.map(({ range, role, title, draftId }) => ({ range, role, title, draftId }));
  return { coverageHash: sha256(JSON.stringify(canonical)), bodyUnitCount, attachmentUnitCount, unresolvedCount };
}

function isLowSurrogate(code: number): boolean { return code >= 0xdc00 && code <= 0xdfff; }
function isHighSurrogate(code: number): boolean { return code >= 0xd800 && code <= 0xdbff; }

type RuleHeadingKind = "chapter" | "volume";

const RULE_NUMERAL = "零〇一二三四五六七八九十百千万两\\d";
const RULE_CHAPTER_HEADING = new RegExp(
  `^(?:第[${RULE_NUMERAL}]+[章节回].{0,100}|chapter\\s+[0-9ivxlcdm]+(?:[\\s.:：—-].{0,100})?|(?:序章|序言|前言|楔子|尾声|后记|番外(?:篇)?)(?:\\s.{0,100})?)$`,
  "iu",
);
const RULE_VOLUME_HEADING = new RegExp(
  `^(?:第[${RULE_NUMERAL}]+[卷部篇集].{0,100}|卷[${RULE_NUMERAL}]+(?:\\s.{0,100})?|(?:book|part)\\s+[0-9ivxlcdm]+(?:[\\s.:：—-].{0,100})?)$`,
  "iu",
);

function stripMarkdownHeading(line: string): string {
  const trimmed = line.trim();
  const atx = trimmed.replace(/^#{1,6}\s+/u, "");
  const label = atx !== trimmed ? atx.replace(/\s+#+\s*$/u, "") : atx;
  return label.replace(/^\*\*((?:(?!\*\*).)+)\*\*$/u, "$1").trim();
}

function classifyRuleHeading(label: string): RuleHeadingKind | null {
  if (RULE_CHAPTER_HEADING.test(label)) return "chapter";
  if (RULE_VOLUME_HEADING.test(label)) return "volume";
  return null;
}

export function detectRulePartition(text: string): ManuscriptPartitionUnit[] {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const lines = lineStarts.map((start, index) => {
    const end = lineStarts[index + 1] ?? text.length;
    return { start, line: text.slice(start, end).replace(/[\r\n]+$/u, "") };
  });
  const headings: Array<{ start: number; title: string; kind: RuleHeadingKind }> = [];
  let tocStart: number | null = null;
  let fence: { marker: string; length: number } | null = null;
  for (const { start, line } of lines) {
    const trimmed = line.trim();
    if (fence) {
      const close = /^(\x60{3,}|~{3,})\s*$/u.exec(trimmed);
      if (close && close[1]![0] === fence.marker && close[1]!.length >= fence.length) fence = null;
      continue;
    }
    const open = /^(\x60{3,}|~{3,})/u.exec(trimmed);
    if (open) {
      const marker = open[1]![0]!;
      const length = open[1]!.length;
      if (marker !== "\x60" || !trimmed.slice(length).includes("\x60")) {
        fence = { marker, length };
        continue;
      }
    }
    const label = stripMarkdownHeading(line);
    if (!label) continue;
    if (tocStart === null && /^(?:目录|目\s*次|contents)$/iu.test(label)) tocStart = start;
    const kind = classifyRuleHeading(label);
    if (kind) headings.push({ start, title: label, kind });
  }
  const hasChapterHeadings = headings.some((item) => item.kind === "chapter");
  const activeHeadings: Array<{ start: number; title: string; kind: RuleHeadingKind }> = hasChapterHeadings
    ? headings.filter((item) => item.kind !== "volume")
    : [...headings];
  if (tocStart !== null && !headings.some((item) => item.start === tocStart)) {
    activeHeadings.push({ start: tocStart, title: "目录候选（请核对）", kind: "chapter" });
  }
  activeHeadings.sort((a, b) => a.start - b.start);
  const boundaries = activeHeadings.length ? activeHeadings : [{ start: 0, title: "全文（章节边界待确认）" }];
  const units: ManuscriptPartitionUnit[] = [];
  const frontEnd = boundaries[0]!.start;
  if (frontEnd > 0) {
    const prefix = text.slice(0, frontEnd);
    const toc = /(?:目录|目\s*次|contents)/iu.test(prefix) && /(?:第[零〇一二三四五六七八九十百千万\d]+章|chapter\s+[0-9ivxlcdm]+)/iu.test(prefix);
    units.push({ draftId: randomUUID(), range: { start: 0, end: frontEnd }, role: toc ? "toc" : "front_matter", title: toc ? "目录候选（请核对）" : "前言及未分类内容", needsReview: true });
  }
  for (let i = 0; i < boundaries.length; i++) {
    const current = boundaries[i]!;
    const end = boundaries[i + 1]?.start ?? text.length;
    if (end <= current.start) continue;
    const backMatter = /^(后记)/u.test(current.title);
    let role: ManuscriptPartitionUnit["role"] = backMatter ? "back_matter" : "body";
    if (current.title === "目录候选（请核对）") role = "toc";
    units.push({ draftId: randomUUID(), range: { start: current.start, end }, role, title: current.title, confidence: activeHeadings.length ? 0.7 : 0.1, needsReview: true });
  }
  if (!units.length && text.length) units.push({ draftId: randomUUID(), range: { start: 0, end: text.length }, role: "body", title: "全文（章节边界待确认）", needsReview: true });
  return units;
}

/** Short-story boundaries are reviewable candidates, never a semantic decision. */
export function detectShortStoryPartition(text: string): ManuscriptPartitionUnit[] {
  const starts = [0];
  const separator = /\r?\n[ \t]*\r?\n[ \t]*/gu;
  for (const match of text.matchAll(separator)) {
    const start = (match.index ?? 0) + match[0].length;
    if (start < text.length && start > starts.at(-1)!) starts.push(start);
  }
  if (starts.length === 1) return [{draftId: randomUUID(), range: {start: 0, end: text.length}, role: "body", title: "全文（短篇分节待确认）", confidence: 0.2, needsReview: true}];
  return starts.map((start, index) => ({
    draftId: randomUUID(), range: {start, end: starts[index + 1] ?? text.length}, role: "body" as const,
    title: `分节候选 ${index + 1}`, confidence: 0.2, needsReview: true,
  }));
}

export type { ManuscriptRange };
