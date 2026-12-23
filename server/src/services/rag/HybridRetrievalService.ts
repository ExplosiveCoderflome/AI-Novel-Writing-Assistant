import { prisma } from "../../db/prisma";
import { ragConfig } from "../../config/rag";
import { compactSnippet, normalizeRagText, toKeywordTerms } from "./utils";
import { EmbeddingService } from "./EmbeddingService";
import { VectorStoreService } from "./VectorStoreService";
import { resolveKnowledgeDocumentIds } from "../knowledge/common";
import { RAG_OWNER_TYPES, type RagOwnerType, type RagSearchOptions, type RetrievedChunk } from "./types";
import { hasRagFacets, normalizeRagFacets, type RagChunkFacets } from "./chunkFacets";
import { RagRetrievalTracer } from "./RagRetrievalTracer";
import { RagRerankerService, resolveRerankerCandidateLimit } from "./RagRerankerService";
import { filterCurrentArtifactChunks } from "./facts";
import { filterChapterCharacterScope } from "./facts/ChapterCharacterScope";

import {ragReadOnlyExecution, scopedRagRetrieve} from "./execution";

const RRF_K = 60;
const NON_KNOWLEDGE_OWNER_TYPES = RAG_OWNER_TYPES.filter((item) => item !== "knowledge_document");

function toOwnerTypes(raw?: RagOwnerType[]): RagOwnerType[] | undefined {
  if (!raw || raw.length === 0) {
    return undefined;
  }
  return Array.from(new Set(raw));
}

function toOwnerIds(raw?: string[]): string[] | undefined {
  if (!raw || raw.length === 0) {
    return undefined;
  }
  return Array.from(new Set(raw.map((item) => item.trim()).filter(Boolean)));
}

interface SearchScopeOptions {
  tenantId: string;
  novelId?: string;
  worldId?: string;
  ownerTypes?: RagOwnerType[];
  ownerIds?: string[];
  facets?: RagChunkFacets;
  vectorCandidates?: number;
  keywordCandidates?: number;
}

export interface RagFacetRetrievalOptions extends Omit<RagSearchOptions, "facets"> {
  query: string;
  facets: RagChunkFacets;
}

function buildFacetWhere(facets?: RagChunkFacets) {
  if (!hasRagFacets(facets)) {
    return {};
  }
  const andClauses = Object.entries(facets ?? {}).flatMap(([key, values]) => {
    const normalizedValues = Array.from(new Set((values ?? []).map((item) => item.trim()).filter(Boolean)));
    if (normalizedValues.length === 0) {
      return [];
    }
    return [{
      OR: normalizedValues.map((value) => ({
        facetKeys: { contains: `|${key}=${value}|` },
      })),
    }];
  });
  return {
    AND: andClauses,
  };
}

export interface RagContextBlockResult {
  text: string;
  status: "disabled" | "injected" | "empty" | "degraded_error";
  hitCount: number;
  vectorError?: string;
}

export class HybridRetrievalService {
  constructor(
    private readonly embeddingService: EmbeddingService,
    private readonly vectorStoreService: VectorStoreService,
    private readonly rerankerService: RagRerankerService = new RagRerankerService(),
  ) {}

  private fuseRrf(vectorResults: RetrievedChunk[], keywordResults: RetrievedChunk[], finalTopK: number): RetrievedChunk[] {
    const scoreMap = new Map<string, { item: RetrievedChunk; score: number }>();

    vectorResults.forEach((item, index) => {
      const key = item.id;
      const current = scoreMap.get(key);
      const nextScore = (current?.score ?? 0) + 1 / (RRF_K + index + 1);
      scoreMap.set(key, {
        item: current?.item ?? item,
        score: nextScore,
      });
    });

    keywordResults.forEach((item, index) => {
      const key = item.id;
      const current = scoreMap.get(key);
      const nextScore = (current?.score ?? 0) + 1 / (RRF_K + index + 1);
      scoreMap.set(key, {
        item: current?.item ?? item,
        score: nextScore,
      });
    });

    return Array.from(scoreMap.values())
      .sort((a, b) => b.score - a.score || a.item.chunkOrder - b.item.chunkOrder)
      .slice(0, finalTopK)
      .map((entry) => ({
        ...entry.item,
        score: entry.score,
      }));
  }

  /** 叙事距离衰减：与 currentChapterOrder 距离越远的章节 chunk 权重越低 */
  private applyNarrativeDecay(
    chunks: RetrievedChunk[],
    currentChapterOrder: number,
    decayRate: number,
  ): RetrievedChunk[] {
    return chunks.map((chunk) => {
      let chapterOrder: number | undefined;
      let importance: string | undefined;
      if (chunk.metadataJson) {
        try {
          const meta = JSON.parse(chunk.metadataJson) as Record<string, unknown>;
          chapterOrder = typeof meta.chapterOrder === "number" ? meta.chapterOrder : typeof meta.order === "number" ? meta.order : undefined;
          importance = typeof meta.importance === "string" ? meta.importance : undefined;
        } catch {
          // ignore
        }
      }
      if (chapterOrder == null) return chunk;
      const isCritical = importance === "critical";
      const distance = Math.abs(currentChapterOrder - chapterOrder);
      const decayFactor = isCritical ? 1 : Math.exp(-decayRate * distance);
      return { ...chunk, score: chunk.score * decayFactor };
    });
  }

  private extractContextPrefix(metadataJson: string | null | undefined): string | undefined {
    if (!metadataJson) {
      return undefined;
    }
    try {
      const metadata = JSON.parse(metadataJson) as Record<string, unknown>;
      return typeof metadata.contextPrefix === "string" && metadata.contextPrefix.trim()
        ? metadata.contextPrefix.trim()
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async keywordSearch(query: string, options: SearchScopeOptions): Promise<RetrievedChunk[]> {
    const terms = toKeywordTerms(query);
    if (terms.length === 0) {
      return [];
    }
    const ownerTypes = toOwnerTypes(options.ownerTypes);
    const ownerIds = toOwnerIds(options.ownerIds);
    const rows = await prisma.knowledgeChunk.findMany({
      where: {
        tenantId: options.tenantId,
        ...(options.novelId ? { novelId: options.novelId } : {}),
        ...(options.worldId ? { worldId: options.worldId } : {}),
        ...(ownerTypes ? { ownerType: { in: ownerTypes } } : {}),
        ...(ownerIds ? { ownerId: { in: ownerIds } } : {}),
        ...buildFacetWhere(options.facets),
        OR: terms.flatMap((term) => [
          { chunkText: { contains: term } },
          { metadataJson: { contains: term } },
        ]),
      },
      orderBy: [{ updatedAt: "desc" }, { chunkOrder: "asc" }],
      take: options.keywordCandidates ?? ragConfig.keywordCandidates,
    });
    return rows.map((row) => ({
      id: row.id,
      ownerType: row.ownerType as RagOwnerType,
      ownerId: row.ownerId,
      score: 0,
      title: row.title ?? undefined,
      chunkText: row.chunkText,
      chunkOrder: row.chunkOrder,
      novelId: row.novelId ?? undefined,
      worldId: row.worldId ?? undefined,
      metadataJson: row.metadataJson ?? undefined,
      contextPrefix: this.extractContextPrefix(row.metadataJson),
      source: "keyword" as const,
      retrievalSource: "keyword" as const,
    }));
  }

  private async vectorSearch(
    query: string,
    options: SearchScopeOptions,
    onError?: (error: unknown) => void,
  ): Promise<RetrievedChunk[]> {
    try {
      const embedding = await this.embeddingService.embedTexts([query]);
      const queryVector = embedding.vectors[0];
      if (!queryVector || queryVector.length === 0) {
        return [] as RetrievedChunk[];
      }
      await this.vectorStoreService.ensureCollection(queryVector.length);
      const searchRows = await this.vectorStoreService.search(queryVector, options.vectorCandidates ?? ragConfig.vectorCandidates, {
        tenantId: options.tenantId,
        novelId: options.novelId,
        worldId: options.worldId,
        ownerTypes: toOwnerTypes(options.ownerTypes),
        ownerIds: toOwnerIds(options.ownerIds),
        facets: options.facets,
      });
      return searchRows.map((row) => ({
        id: row.id,
        ownerType: row.payload.ownerType,
        ownerId: row.payload.ownerId,
        score: row.score,
        title: row.payload.title,
        chunkText: row.payload.chunkText,
        chunkOrder: row.payload.chunkOrder,
        novelId: row.payload.novelId,
        worldId: row.payload.worldId,
        metadataJson: row.payload.metadataJson,
        contextPrefix: row.payload.contextPrefix ?? this.extractContextPrefix(row.payload.metadataJson),
        source: "vector" as const,
        retrievalSource: "vector" as const,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn("[rag] vectorSearch failed, falling back to keyword search", {
        novelId: options.novelId,
        worldId: options.worldId,
        ownerTypes: options.ownerTypes,
        error: message,
      });
      onError?.(error);
      return [] as RetrievedChunk[];
    }
  }

  async retrieve(query: string, options: RagSearchOptions = {}): Promise<RetrievedChunk[]> {
    return scopedRagRetrieve(query, options, () => this.retrieveCurrent(query, options));
  }

  private async retrieveCurrent(
    query: string,
    options: RagSearchOptions,
    diagnostics?: { vectorErrors: string[] },
  ): Promise<RetrievedChunk[]> {
    if (!ragConfig.enabled) {
      return [];
    }
    const normalizedQuery = normalizeRagText(query);
    if (!normalizedQuery) {
      return [];
    }
    const tenantId = options.tenantId ?? ragConfig.defaultTenantId;
    const tracer = new RagRetrievalTracer({
      query: normalizedQuery,
      tenantId,
      novelId: options.novelId,
      worldId: options.worldId,
      options,
    });

    try {
    const finalTopK = options.finalTopK ?? ragConfig.finalTopK;
    const rerankerCandidateLimit = resolveRerankerCandidateLimit(finalTopK, options.rerankerCandidateLimit);
    const fusionTopK = (options.rerankerEnabled ?? ragConfig.rerankerEnabled)
      ? Math.max(finalTopK, rerankerCandidateLimit)
      : finalTopK;
    const facets = normalizeRagFacets(options.facets);
    const filteredBaseOwnerTypes = (options.ownerTypes ?? NON_KNOWLEDGE_OWNER_TYPES)
      .filter((item) => item !== "knowledge_document");
    const baseOwnerTypes = options.ownerTypes
      ? toOwnerTypes(filteredBaseOwnerTypes)
      : toOwnerTypes(NON_KNOWLEDGE_OWNER_TYPES);
    const shouldSearchKnowledgeDocuments = Array.isArray(options.knowledgeDocumentIds)
      || !options.ownerTypes
      || options.ownerTypes.includes("knowledge_document");
    const knowledgeDocumentIds = shouldSearchKnowledgeDocuments
      ? await resolveKnowledgeDocumentIds({
        targetType: options.novelId ? "novel" : options.worldId ? "world" : undefined,
        targetId: options.novelId ?? options.worldId,
        worldId: options.worldId,
        knowledgeDocumentIds: options.knowledgeDocumentIds,
      })
      : [];

    const baseScope: SearchScopeOptions | null = options.ownerTypes && filteredBaseOwnerTypes.length === 0
      ? null
      : {
        tenantId,
        novelId: options.novelId,
        worldId: options.worldId,
        ownerTypes: baseOwnerTypes,
        facets,
        vectorCandidates: options.vectorCandidates,
        keywordCandidates: options.keywordCandidates,
      };
    const knowledgeScope: SearchScopeOptions | null = knowledgeDocumentIds.length > 0
      ? {
        tenantId,
        ownerTypes: ["knowledge_document"],
        ownerIds: knowledgeDocumentIds,
        facets,
        vectorCandidates: options.vectorCandidates,
        keywordCandidates: options.keywordCandidates,
      }
      : null;
    tracer.setScope({
      resolvedKnowledgeDocumentIds: knowledgeDocumentIds,
      baseOwnerTypes,
      shouldSearchKnowledgeDocuments,
    });

    const runSearches = async (scopes: {
      baseScope: SearchScopeOptions | null;
      knowledgeScope: SearchScopeOptions | null;
    }) => {
      const traceSearch = async (
        stage: "vector" | "keyword",
        search: () => Promise<RetrievedChunk[]>,
      ) => {
        const startedAt = Date.now();
        const rows = await search();
        tracer.record(stage, {
          elapsedMs: Date.now() - startedAt,
          count: rows.length,
        });
        return rows;
      };
      const recordVectorError = (error: unknown) => {
        if (!diagnostics) return;
        const message = error instanceof Error ? error.message : String(error);
        if (message && !diagnostics.vectorErrors.includes(message)) {
          diagnostics.vectorErrors.push(message);
        }
      };
      const [
        baseVectorRows,
        baseKeywordRows,
        knowledgeVectorRows,
        knowledgeKeywordRows,
      ] = await Promise.all([
        scopes.baseScope ? traceSearch("vector", () => this.vectorSearch(normalizedQuery, scopes.baseScope!, recordVectorError)) : Promise.resolve([] as RetrievedChunk[]),
        scopes.baseScope ? traceSearch("keyword", () => this.keywordSearch(normalizedQuery, scopes.baseScope!)) : Promise.resolve([] as RetrievedChunk[]),
        scopes.knowledgeScope ? traceSearch("vector", () => this.vectorSearch(normalizedQuery, scopes.knowledgeScope!, recordVectorError)) : Promise.resolve([] as RetrievedChunk[]),
        scopes.knowledgeScope ? traceSearch("keyword", () => this.keywordSearch(normalizedQuery, scopes.knowledgeScope!)) : Promise.resolve([] as RetrievedChunk[]),
      ]);
      const fusionStartedAt = Date.now();
      const allRows = [...baseVectorRows, ...knowledgeVectorRows, ...baseKeywordRows, ...knowledgeKeywordRows];
      const scopedRows = filterChapterCharacterScope(allRows, options.chapterCharacterScope);
      const validRows = new Set(await filterCurrentArtifactChunks(scopedRows, options));
      const fusedRows = this.fuseRrf(
        [...baseVectorRows, ...knowledgeVectorRows].filter(row => validRows.has(row)),
        [...baseKeywordRows, ...knowledgeKeywordRows].filter(row => validRows.has(row)),
        fusionTopK,
      );
      tracer.record("fusion", {
        elapsedMs: Date.now() - fusionStartedAt,
        count: fusedRows.length,
      });
      return fusedRows;
    };

    let fused = await runSearches({ baseScope, knowledgeScope });
    if (fused.length === 0 && hasRagFacets(facets)) {
      tracer.record("fallback", { triggered: true });
      fused = await runSearches({
        baseScope: baseScope ? { ...baseScope, facets: undefined } : null,
        knowledgeScope: knowledgeScope ? { ...knowledgeScope, facets: undefined } : null,
      });
    }

    if ((options.rerankerEnabled ?? ragConfig.rerankerEnabled) && fused.length > 0) {
      const rerankerStartedAt = Date.now();
      const candidates = fused.slice(0, rerankerCandidateLimit);
      const rerankerOutput = await this.rerankerService.rerank({
        query: normalizedQuery,
        topK: Math.min(finalTopK, candidates.length),
        documents: candidates.map((item) => ({
          id: item.id,
          title: item.title,
          text: [item.contextPrefix, item.chunkText].filter(Boolean).join("\n\n"),
          ownerType: item.ownerType,
          ownerId: item.ownerId,
        })),
      });
      tracer.record("reranker", {
        elapsedMs: Date.now() - rerankerStartedAt,
        used: rerankerOutput.used,
        inputCount: candidates.length,
        outputCount: rerankerOutput.results.length,
        error: rerankerOutput.error,
      });
      if (rerankerOutput.used && rerankerOutput.results.length > 0) {
        fused = this.rerankerService.applyResults(candidates, rerankerOutput.results);
      }
    }

    const currentChapterOrder = options.currentChapterOrder;
    const decayRate = options.narrativeDecayRate ?? 0.05;
    if (currentChapterOrder != null && Number.isFinite(currentChapterOrder)) {
      const decayStartedAt = Date.now();
      fused = this.applyNarrativeDecay(fused, currentChapterOrder, decayRate);
      fused = fused
        .sort((a, b) => b.score - a.score || a.chunkOrder - b.chunkOrder)
        .slice(0, finalTopK);
      tracer.record("decay", { elapsedMs: Date.now() - decayStartedAt });
    } else {
      fused = fused.slice(0, finalTopK);
    }

    tracer.record("hits", { rows: fused });
    return fused;
    } finally {
      if (!ragReadOnlyExecution()) tracer.flushAsync();
    }
  }

  /** Source-version inventory for a protected read; ranking and ordinary retrieval stay in retrieveCurrent. */
  async describeReadSources(options: RagSearchOptions): Promise<unknown> {
    const tenantId = options.tenantId ?? ragConfig.defaultTenantId;
    const owners = (options.ownerTypes ?? NON_KNOWLEDGE_OWNER_TYPES).filter(type => type !== "knowledge_document");
    const documents = Array.isArray(options.knowledgeDocumentIds) || !options.ownerTypes || options.ownerTypes.includes("knowledge_document")
      ? await resolveKnowledgeDocumentIds({targetType: options.novelId ? "novel" : options.worldId ? "world" : undefined,
        targetId: options.novelId ?? options.worldId, worldId: options.worldId, knowledgeDocumentIds: options.knowledgeDocumentIds}) : [];
    const scopes = [
      ...(owners.length ? [{novelId: options.novelId, worldId: options.worldId, ownerType: {in: owners}}] : []),
      ...(documents.length ? [{ownerType: {in: ["knowledge_document" as const]}, ownerId: {in: documents}}] : []),
    ];
    const chunks = scopes.length ? await prisma.knowledgeChunk.findMany({where: {tenantId, OR: scopes},
      select: {id: true, chunkHash: true, updatedAt: true, indexedAt: true, metadataJson: true,
        embedProvider: true, embedModel: true, embedVersion: true}, orderBy: {id: "asc"}}) : [];
    return {documents: documents.sort(), chunks};
  }

  async retrieveByFacet(input: RagFacetRetrievalOptions): Promise<RetrievedChunk[]> {
    const { query, facets, ...options } = input;
    return this.retrieve(query, {
      ...options,
      facets,
    });
  }

  async buildContextBlockWithStatus(query: string, options: RagSearchOptions = {}): Promise<RagContextBlockResult> {
    if (!ragConfig.enabled) {
      return { text: "", status: "disabled", hitCount: 0 };
    }
    const diagnostics = { vectorErrors: [] as string[] };
    const rows = await scopedRagRetrieve(query, options, () => this.retrieveCurrent(query, options, diagnostics));
    const vectorError = diagnostics.vectorErrors.length > 0 ? diagnostics.vectorErrors.join("；") : undefined;
    if (rows.length === 0) {
      return {
        text: "",
        status: vectorError ? "degraded_error" : "empty",
        hitCount: 0,
        ...(vectorError ? { vectorError } : {}),
      };
    }
    const text = rows
      .map((item, index) => {
        const sourceLabel = item.source === "reranked" ? "reranked" : item.source === "vector" ? "vector" : "keyword";
        const title = item.title?.trim() ? ` | ${item.title.trim()}` : "";
        const contextPrefix = item.contextPrefix?.trim() ? `${item.contextPrefix.trim()}\n` : "";
        return `[RAG-${index + 1}] (${sourceLabel}) ${item.ownerType}:${item.ownerId}${title}\n${contextPrefix}${compactSnippet(item.chunkText)}`;
      })
      .join("\n\n");
    return {
      text,
      status: "injected",
      hitCount: rows.length,
      ...(vectorError ? { vectorError } : {}),
    };
  }

  async buildContextBlock(query: string, options: RagSearchOptions = {}): Promise<string> {
    const result = await this.buildContextBlockWithStatus(query, options);
    return result.text;
  }
}
