import { randomUUID } from "node:crypto";
import { explainModelError } from "@ai-novel/shared/errors";
import { runWithLlmUsageTracking } from "../../../../llm/usageTracking";
import { AppError } from "../../../../middleware/errorHandler";
import { extractStructuredOutputErrorCategory, StructuredOutputError } from "../../../../llm/structuredOutput";
import { outlineImportParsePrompt } from "../../../../prompting/prompts/outline/outline.prompts";
import { validateOutlineDocument, createEmptyOutlineDocument } from "../domain/outlineDocument";
import { applyOutlineImportEdits } from "../domain/outlineImportEdits";
import { OutlineRepository } from "../infrastructure/OutlineRepository";
import { runOutlineProposalStructuredCall } from "./outlineProposalStructuredCall";
import { importOutlineJson } from "./OutlineTransferService";

function errorChain(error: unknown, depth = 0): { messages: string[]; codes: string[]; names: string[] } {
  if (!error || depth > 4 || typeof error !== "object") return { messages: [], codes: [], names: [] };
  const value = error as { message?: unknown; code?: unknown; name?: unknown; cause?: unknown };
  const nested = errorChain(value.cause, depth + 1);
  return {
    messages: [...(typeof value.message === "string" ? [value.message] : []), ...nested.messages],
    codes: [...(typeof value.code === "string" ? [value.code] : []), ...nested.codes],
    names: [...(typeof value.name === "string" ? [value.name] : []), ...nested.names],
  };
}

function isRequestBodyTooLarge(error: unknown): boolean {
  return !!error && typeof error === "object" && "type" in error
    && (error as { type?: unknown }).type === "entity.too.large";
}

function mapImportPromptFailure(error: unknown, chunkIndex: number, chunkCount: number): AppError {
  // Issue #308 has an empty body and no reproduction evidence; these mappings
  // improve preview failure observability without claiming the reporter's case was reproduced.
  const part = `第 ${chunkIndex} 片（共 ${chunkCount} 片）`;
  const modelError = explainModelError(error);
  if (modelError) return new AppError(`大纲导入解析${part}失败。${modelError.title}。${modelError.description}`,
    modelError.code === "model_request_timeout" ? 504 : 502, {
      uiMessage: {key: "outlines:importChunkFailed", params: {index: chunkIndex, total: chunkCount}},
      uiDetails: [modelError.uiMessage],
    });
  const chain = errorChain(error);
  const evidence = error instanceof StructuredOutputError ? error.diagnostics.response : undefined;
  const category = error instanceof StructuredOutputError
    ? error.category
    : extractStructuredOutputErrorCategory(chain.messages.join(" "));
  const signals = `${chain.messages.join(" ")} ${chain.codes.join(" ")} ${chain.names.join(" ")}`;

  if (evidence?.failureReason === "timeout" || /timed?\s*out|timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(signals)) {
    return new AppError(`大纲导入解析${part}等待模型响应超时，请重试或缩短文本后再试。`, 504, { uiMessage: { key: "serviceErrors:outlineImportTimedOutWaitingForTheModelTryAgain", params: { value: String(part) } } });
  }
  if (category === "transport_error" || evidence?.failureReason === "network"
    || /connection|fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|tls|transport/i.test(signals)) {
    return new AppError(`大纲导入解析${part}连接模型服务失败，请检查网络或稍后重试。`, 502, { uiMessage: { key: "serviceErrors:outlineImportCouldntConnectToTheModelCheckYourConnection", params: { value: String(part) } } });
  }
  if (category === "model_unavailable") {
    return new AppError(`大纲导入解析${part}所用模型暂不可用或额度不足，请检查模型设置后重试。`, 502, { uiMessage: { key: "serviceErrors:theModelForOutlineImportIsUnavailableOrOutOf", params: { value: String(part) } } });
  }
  if (category || /schema|json|parse|structured output|结构化输出|格式校验/i.test(signals)) {
    return new AppError(`大纲导入解析${part}未能生成有效的结构化结果，请检查文本内容或更换模型后重试。`, 400, { uiMessage: { key: "serviceErrors:outlineImportReturnedInvalidStructuredDataCheckTheTextOr", params: { value: String(part) } } });
  }
  return new AppError(`大纲导入解析${part}失败，请稍后重试。`, 500, { uiMessage: { key: "serviceErrors:outlineImportFailedTryAgainLater", params: { value: String(part) } } });
}

interface ImportNode {
  clientRef: string;
  title: string;
  summary: string;
  planningDepth: "rough" | "detailed";
  nodeType: "volume" | "chapter" | "character" | "payoff" | "fact";
  parentRef?: string;
  sourceFragment: string;
}

interface SourceCoverage {
  nodeId: string;
  clientRef: string;
  chunkIndex: number;
  start: number;
  end: number;
  text: string;
}

interface UnmatchedSource {
  nodeId: string;
  clientRef: string;
  chunkIndex: number;
  sourceFragment: string;
}

interface Preview {
  userId: string;
  expiresAt: number;
  title: string;
  document: unknown;
  sourceText: string;
  unclassified: string[];
  coverage: SourceCoverage[];
  unmatchedSources: UnmatchedSource[];
}

const previews = new Map<string, Preview>();

function countCoveredLength(coverage: SourceCoverage[]) {
  const ranges = [...coverage].sort((left, right) => left.start - right.start || left.end - right.end);
  let coveredLength = 0;
  let currentStart = -1;
  let currentEnd = -1;
  for (const range of ranges) {
    if (range.start > currentEnd) {
      if (currentEnd >= 0) coveredLength += currentEnd - currentStart;
      currentStart = range.start;
      currentEnd = range.end;
    } else {
      currentEnd = Math.max(currentEnd, range.end);
    }
  }
  return currentEnd >= 0 ? coveredLength + currentEnd - currentStart : 0;
}

export class OutlineImportPreviewService {
  constructor(private readonly repository: OutlineRepository, private readonly ttlMs = 15 * 60_000) {}
  async preview(userId: string, title: string, text: string, format: "markdown" | "text") {
    try {
      return await this.previewInternal(userId, title, text, format);
    } catch (error) {
      if (error instanceof AppError || isRequestBodyTooLarge(error)) throw error;
      throw new AppError("大纲导入预览失败，请检查文本格式或稍后重试。", 500, { uiMessage: { key: "serviceErrors:couldntPreviewTheImportedOutlineCheckTheFormatOrTry" } });
    }
  }

  private async previewInternal(userId: string, title: string, text: string, format: "markdown" | "text") {
    // A leading book heading belongs to the story, not the volume tree. Keep
    // character offsets intact so source coverage remains verifiable.
    const heading = format === "markdown" ? /^(?:\uFEFF)?\s*# ([^\r\n]+?)[ \t]*#*[ \t]*(?=\r?\n|$)/.exec(text) : null;
    const headingTitle = heading?.[1].trim();
    const isSectionHeading = headingTitle && /^(?:第[一二三四五六七八九十百千万零〇两\d]+[卷章]|[卷章][一二三四五六七八九十\d]+|volume\b|chapter\b|(?:人物|角色|伏笔|钩子|固定设定|世界观|设定|待整理备注)(?:[：:]|$))/i.test(headingTitle);
    const bookHeading = heading && headingTitle && !isSectionHeading ? heading : null;
    const parsedTitle = bookHeading ? headingTitle!.replace(/^(?:书名|标题)[：:]\s*/, "") : title;
    const parseText = bookHeading ? " ".repeat(bookHeading[0].length) + text.slice(bookHeading[0].length) : text;
    const importRunId = randomUUID();
    const fragments = parseText.match(/[\s\S]{1,12000}/g) ?? [];
    const outputs: Array<{ nodes: ImportNode[]; unclassifiedFragments: string[] }> = [];
    for (let index = 0; index < fragments.length; index++) {
      try {
        const { output } = await runWithLlmUsageTracking(
          { stage: "outline_import_parse" },
          () => runOutlineProposalStructuredCall({
            asset: outlineImportParsePrompt,
            promptInput: { text: fragments[index], format, chunkIndex: index + 1, chunkCount: fragments.length },
            options: {
              stage: "outline_import_parse",
              entrypoint: "outline_import",
              taskId: importRunId,
              itemKey: `chunk-${index + 1}/${fragments.length}`,
            },
          }),
        );
        outputs.push(output);
      } catch (error) {
        const category = error instanceof StructuredOutputError
          ? error.category
          : extractStructuredOutputErrorCategory(error instanceof Error ? error.message : String(error ?? ""));
        const mapped = error instanceof AppError || isRequestBodyTooLarge(error)
          ? error
          : mapImportPromptFailure(error, index + 1, fragments.length);
        console.error("[outline-import] chunk parse failed", {
          importRunId,
          chunkIndex: index + 1,
          chunkCount: fragments.length,
          format,
          category: category ?? null,
          statusCode: mapped instanceof AppError ? mapped.statusCode : null,
          error: error instanceof Error ? error.message : String(error ?? ""),
        });
        throw mapped;
      }
    }

    const nodes = outputs.flatMap((output, chunkIndex) => output.nodes.map(node => ({ node, chunkIndex })));
    const nodeIds = new Map<ImportNode, string>();
    const refs = new Map<string, string>();
    for (const { node } of nodes) {
      const nodeId = randomUUID();
      nodeIds.set(node, nodeId);
      refs.set(node.clientRef, nodeId);
    }

    let nextChunkStart = 0;
    const chunkStarts = fragments.map(fragment => {
      const start = nextChunkStart;
      nextChunkStart += fragment.length;
      return start;
    });
    const coverage: SourceCoverage[] = [];
    const unmatchedSources: UnmatchedSource[] = [];
    for (const { node, chunkIndex } of nodes) {
      const nodeId = nodeIds.get(node)!;
      const localStart = node.sourceFragment ? fragments[chunkIndex].indexOf(node.sourceFragment) : -1;
      if (localStart < 0) {
        unmatchedSources.push({ nodeId, clientRef: node.clientRef, chunkIndex: chunkIndex + 1, sourceFragment: node.sourceFragment });
        continue;
      }
      const start = chunkStarts[chunkIndex] + localStart;
      coverage.push({ nodeId, clientRef: node.clientRef, chunkIndex: chunkIndex + 1, start, end: start + node.sourceFragment.length, text: node.sourceFragment });
    }

    const document = createEmptyOutlineDocument(parsedTitle);
    if (bookHeading) coverage.unshift({ nodeId: document.story.nodeId, clientRef: "story-title", chunkIndex: 1, start: 0, end: bookHeading[0].length, text: bookHeading[0] });
    document.volumes = nodes.filter(item => item.node.nodeType === "volume").map(({ node }, order) => ({
      nodeId: nodeIds.get(node)!,
      title: node.title,
      order,
      planningDepth: node.planningDepth,
      summary: node.summary,
      chapterNodeIds: [],
    }));
    const volumeFor = new Map<string, string>();
    for (const { node } of nodes) {
      if (node.nodeType === "volume") volumeFor.set(node.clientRef, nodeIds.get(node)!);
    }
    let chapterOrder = 0;
    document.chapters = nodes.filter(item => item.node.nodeType === "chapter").map(({ node }) => ({
      nodeId: nodeIds.get(node)!,
      volumeNodeId: volumeFor.get(node.parentRef ?? "") ?? document.volumes[0]?.nodeId ?? "",
      title: node.title,
      order: chapterOrder++,
      planningDepth: node.planningDepth,
      summary: node.summary,
      characterNodeIds: [],
      payoffNodeIds: [],
    })).filter(chapter => !!chapter.volumeNodeId);
    document.volumes.forEach(volume => {
      volume.chapterNodeIds = document.chapters.filter(chapter => chapter.volumeNodeId === volume.nodeId).map(chapter => chapter.nodeId);
    });
    for (const { node } of nodes) {
      const nodeId = nodeIds.get(node)!;
      if (node.nodeType === "character") document.characters.push({ nodeId, name: node.title, role: node.summary, appearanceNodeIds: [] });
      if (node.nodeType === "payoff") document.payoffs.push({ nodeId, title: node.title, kind: "other", setupDescription: node.summary, payoffDescription: "", setupChapterNodeIds: [], payoffChapterNodeIds: [], relatedNodeIds: [] });
      if (node.nodeType === "fact") document.facts.push({ nodeId, title: node.title, content: node.summary, scope: { type: "story" }, relatedNodeIds: [], immutable: false });
    }
    try {
      validateOutlineDocument(document);
    } catch {
      throw new AppError("导入解析结果未能组成有效的大纲文档，请调整原文的卷章层级后重试。", 400, { uiMessage: { key: "serviceErrors:theImportedOutlineIsInvalidCheckTheVolumeAndChapter" } });
    }

    const token = randomUUID();
    const unclassified = outputs.flatMap(output => output.unclassifiedFragments);
    previews.set(token, { userId, expiresAt: Date.now() + this.ttlMs, title, document, sourceText: text, unclassified, coverage, unmatchedSources });
    return { token, document, unclassified, coverage, unmatchedSources, sourceLength: text.length, coveredLength: countCoveredLength(coverage) };
  }
  async confirm(userId: string, token: string, target: { projectId?: string; expectedVersion?: number; document?: unknown }) {
    const preview = previews.get(token);
    if (!preview || preview.userId !== userId || preview.expiresAt < Date.now()) throw new Error("导入预览已失效，请重新解析");
    const document = applyOutlineImportEdits(preview.document, target.document ?? preview.document);
    previews.delete(token);
    if (target.projectId) {
      if (target.expectedVersion === undefined) throw new Error("缺少大纲版本号");
      try {
        return await this.repository.saveImport(target.projectId, target.expectedVersion, document, preview.sourceText);
      } catch (error) {
        if (error instanceof Error && error.message === "OUTLINE_VERSION_CONFLICT") {
          throw new AppError("大纲已被其他操作更新，请重新加载后再保存", 409, { uiMessage: { key: "serviceErrors:theOutlineChangedElsewhereReloadItBeforeSaving" } });
        }
        throw error;
      }
    }
    return this.repository.createImport(document.story.title, document, preview.sourceText);
  }
  async importJson(input: string, target: { projectId?: string; expectedVersion?: number }) {
    const { title, document } = importOutlineJson(input);
    if (target.projectId) {
      if (target.expectedVersion === undefined) throw new Error("缺少大纲版本号");
      return this.repository.saveImport(target.projectId, target.expectedVersion, document, input);
    }
    return this.repository.createImport(title, document, input);
  }
}
