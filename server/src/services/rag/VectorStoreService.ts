import {isDemoSandbox} from "../../platform/deployment/demo/config";
import { ragConfig } from "../../config/rag";
import type { RagOwnerType } from "./types";
import type { RagChunkFacets } from "./chunkFacets";
import { runWithConcurrency } from "./utils";

interface QdrantPayload {
  tenantId: string;
  ownerType: RagOwnerType;
  ownerId: string;
  novelId?: string;
  worldId?: string;
  title?: string;
  chunkText: string;
  contextPrefix?: string;
  contextVersion?: number;
  contextSourceHash?: string;
  searchText?: string;
  chunkHash: string;
  chunkOrder: number;
  metadataJson?: string;
  facetKeys?: string | null;
  chapterAnchor?: string | string[] | null;
  genreTags?: string[];
  sellingPointTags?: string[];
  targetReaders?: string[];
  strengths?: string[];
  weaknesses?: string[];
  characterRole?: string[];
}

interface QdrantPoint {
  id: string;
  vector: number[];
  payload: QdrantPayload;
}

export interface VectorSearchResult {
  id: string;
  score: number;
  payload: QdrantPayload;
}

interface VectorSearchFilter {
  tenantId: string;
  novelId?: string;
  worldId?: string;
  ownerTypes?: RagOwnerType[];
  ownerIds?: string[];
  facets?: RagChunkFacets;
}

function buildHeaders(): HeadersInit {
  return {
    "Content-Type": "application/json",
    ...(ragConfig.qdrantApiKey ? { "api-key": ragConfig.qdrantApiKey } : {}),
  };
}

function normalizeQdrantUrl(qdrantUrl: string): string {
  return qdrantUrl.trim().replace(/\/+$/, "");
}

function toCollectionBaseUrl(qdrantUrl: string, collection: string): string {
  return `${normalizeQdrantUrl(qdrantUrl)}/collections/${collection}`;
}

function toCollectionUrl(suffix: string): string {
  return `${toCollectionBaseUrl(ragConfig.qdrantUrl, ragConfig.qdrantCollection)}${suffix}`;
}

async function consumeResponseBody(response: Response): Promise<void> {
  if (response.bodyUsed) {
    return;
  }
  try {
    await response.body?.cancel();
  } catch {
    // ignore stream cancel errors
  }
}

function estimateJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

import {protectRagRead, ragReadOnlyExecution, RagIndexUnavailableError} from "./execution";

export class VectorStoreService {
  private ensuredCollectionKey = "";
  private ensuredCollectionBaseUrl = "";
  private readonly inFlightEnsure = new Map<string, Promise<void>>();
  private readonly upsertWrapperBytes = estimateJsonBytes({ points: [] });
  private static readonly timeoutPattern = /Qdrant 请求超时/;
  private static readonly logPrefix = "[RAG][Qdrant]";

  private invalidateCollectionCache(targetUrl: string): void {
    if (!this.ensuredCollectionBaseUrl) {
      return;
    }
    if (
      targetUrl === this.ensuredCollectionBaseUrl
      || targetUrl.startsWith(`${this.ensuredCollectionBaseUrl}/`)
      || targetUrl.startsWith(`${this.ensuredCollectionBaseUrl}?`)
    ) {
      this.ensuredCollectionKey = "";
      this.ensuredCollectionBaseUrl = "";
    }
  }

  private logInfo(message: string, meta?: Record<string, unknown>): void {
    if (!ragConfig.verboseLog) {
      return;
    }
    if (meta) {
      console.info(`${VectorStoreService.logPrefix} ${message}`, meta);
      return;
    }
    console.info(`${VectorStoreService.logPrefix} ${message}`);
  }

  private logWarn(message: string, meta?: Record<string, unknown>): void {
    if (!ragConfig.verboseLog) {
      return;
    }
    if (meta) {
      console.warn(`${VectorStoreService.logPrefix} ${message}`, meta);
      return;
    }
    console.warn(`${VectorStoreService.logPrefix} ${message}`);
  }

  private async fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
    if (isDemoSandbox()) throw new Error("体验空间未启用向量检索。");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ragConfig.qdrantTimeoutMs);
    try {
      return await fetch(url, {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`Qdrant 请求超时（>${ragConfig.qdrantTimeoutMs}ms）。`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await this.fetchWithTimeout(url, {
      ...init,
      headers: {
        ...buildHeaders(),
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) {
      if (response.status === 404) {
        this.invalidateCollectionCache(url);
      }
      const text = await response.text();
      throw new Error(`Qdrant 请求失败(${response.status})：${text}`);
    }
    return await response.json() as T;
  }

  private async upsertPointBatch(points: QdrantPoint[]): Promise<void> {
    await this.request(toCollectionUrl("/points?wait=true"), {
      method: "PUT",
      body: JSON.stringify({ points }),
    });
  }

  private async upsertPointBatchAdaptive(
    points: QdrantPoint[],
    context: { batchIndex: number; totalBatches: number; depth: number },
  ): Promise<void> {
    const startedAt = Date.now();
    const batchBytes = estimateJsonBytes({ points });
    try {
      await this.upsertPointBatch(points);
      this.logInfo("Upsert batch succeeded.", {
        batch: `${context.batchIndex}/${context.totalBatches}`,
        depth: context.depth,
        points: points.length,
        bytes: batchBytes,
        elapsedMs: Date.now() - startedAt,
      });
      return;
    } catch (error) {
      const isTimeout = error instanceof Error && VectorStoreService.timeoutPattern.test(error.message);
      if (!isTimeout || points.length <= 1) {
        this.logWarn("Upsert batch failed.", {
          batch: `${context.batchIndex}/${context.totalBatches}`,
          depth: context.depth,
          points: points.length,
          bytes: batchBytes,
          elapsedMs: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      this.logWarn("Upsert batch timed out; split and retry.", {
        batch: `${context.batchIndex}/${context.totalBatches}`,
        depth: context.depth,
        points: points.length,
        bytes: batchBytes,
      });
    }

    const splitAt = Math.ceil(points.length / 2);
    await this.upsertPointBatchAdaptive(points.slice(0, splitAt), {
      ...context,
      depth: context.depth + 1,
    });
    await this.upsertPointBatchAdaptive(points.slice(splitAt), {
      ...context,
      depth: context.depth + 1,
    });
  }

  private splitPointBatches(points: QdrantPoint[]): QdrantPoint[][] {
    const maxBytes = ragConfig.qdrantUpsertMaxBytes;
    const batches: QdrantPoint[][] = [];
    let currentBatch: QdrantPoint[] = [];
    let currentBytes = this.upsertWrapperBytes;

    for (const point of points) {
      const pointBytes = estimateJsonBytes(point);
      const singlePointBytes = this.upsertWrapperBytes + pointBytes;
      if (singlePointBytes > maxBytes) {
        throw new Error(
          `Qdrant single point payload is too large: point=${point.id}, bytes=${singlePointBytes}, limit=${maxBytes}`,
        );
      }

      const separatorBytes = currentBatch.length > 0 ? 1 : 0;
      if (currentBatch.length > 0 && currentBytes + separatorBytes + pointBytes > maxBytes) {
        batches.push(currentBatch);
        currentBatch = [point];
        currentBytes = this.upsertWrapperBytes + pointBytes;
        continue;
      }

      currentBatch.push(point);
      currentBytes += separatorBytes + pointBytes;
    }

    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }

    return batches;
  }

  private readonly PAYLOAD_INDEX_FIELDS = [
    "tenantId", "ownerType", "ownerId", "novelId", "worldId",
    "characterRole", "chapterAnchor", "genreTags", "sellingPointTags",
  ] as const;

  private async ensurePayloadIndexes(collectionBaseUrl: string): Promise<void> {
    for (const field of this.PAYLOAD_INDEX_FIELDS) {
      let response: Response;
      try {
        response = await this.fetchWithTimeout(`${collectionBaseUrl}/index`, {
          method: "PUT",
          headers: buildHeaders(),
          body: JSON.stringify({ field_name: field, field_schema: "keyword" }),
        });
      } catch {
        // 已存在或非关键网络抖动时忽略
        continue;
      }
      if (response.status === 404) {
        this.invalidateCollectionCache(collectionBaseUrl);
        const text = await response.text();
        throw new Error(`Qdrant 请求失败(404)：${text}`);
      }
      await consumeResponseBody(response);
    }
    this.logInfo("Payload indexes ensured.", { fields: this.PAYLOAD_INDEX_FIELDS });
  }

  private async verifyExistingCollectionDimension(
    response: Response,
    collection: string,
    dimension: number,
  ): Promise<void> {
    const payload = await response.json() as {
      result?: {
        config?: {
          params?: {
            vectors?: { size?: number };
          };
        };
      };
    };
    const existingDimension = payload.result?.config?.params?.vectors?.size;
    if (typeof existingDimension === "number" && existingDimension !== dimension) {
      throw new Error(`Qdrant 集合维度不匹配：existing=${existingDimension}, expected=${dimension}`);
    }
    this.logInfo("Collection ready.", {
      collection,
      expectedDimension: dimension,
      existingDimension: existingDimension ?? dimension,
    });
  }

  private async ensureCollectionInternal(
    qdrantUrl: string,
    collection: string,
    dimension: number,
    collectionKey: string,
  ): Promise<void> {
    const normalizedUrl = normalizeQdrantUrl(qdrantUrl);
    const collectionBaseUrl = toCollectionBaseUrl(normalizedUrl, collection);
    const getResponse = await this.fetchWithTimeout(collectionBaseUrl, { headers: buildHeaders() });
    if (getResponse.status === 404) {
      await consumeResponseBody(getResponse);
      this.logInfo("Collection not found; creating collection.", {
        collection,
        dimension,
      });
      const createResponse = await this.fetchWithTimeout(collectionBaseUrl, {
        method: "PUT",
        headers: buildHeaders(),
        body: JSON.stringify({
          vectors: {
            size: dimension,
            distance: "Cosine",
          },
        }),
      });
      if (createResponse.status === 409) {
        await consumeResponseBody(createResponse);
        const recheckResponse = await this.fetchWithTimeout(collectionBaseUrl, { headers: buildHeaders() });
        if (!recheckResponse.ok) {
          const text = await recheckResponse.text();
          throw new Error(`Qdrant 集合检查失败(${recheckResponse.status})：${text}`);
        }
        await this.verifyExistingCollectionDimension(recheckResponse, collection, dimension);
      } else if (!createResponse.ok) {
        const text = await createResponse.text();
        throw new Error(`Qdrant 请求失败(${createResponse.status})：${text}`);
      } else {
        await consumeResponseBody(createResponse);
      }
      await this.ensurePayloadIndexes(collectionBaseUrl);
      if (normalizeQdrantUrl(ragConfig.qdrantUrl) === normalizedUrl && ragConfig.qdrantCollection === collection) {
        this.ensuredCollectionKey = collectionKey;
        this.ensuredCollectionBaseUrl = collectionBaseUrl;
      }
      return;
    }
    if (!getResponse.ok) {
      const text = await getResponse.text();
      throw new Error(`Qdrant 集合检查失败(${getResponse.status})：${text}`);
    }
    await this.verifyExistingCollectionDimension(getResponse, collection, dimension);
    // 已有集合也确保 payload index 存在（幂等操作）
    await this.ensurePayloadIndexes(collectionBaseUrl);
    if (normalizeQdrantUrl(ragConfig.qdrantUrl) === normalizedUrl && ragConfig.qdrantCollection === collection) {
      this.ensuredCollectionKey = collectionKey;
      this.ensuredCollectionBaseUrl = collectionBaseUrl;
    }
  }

  async ensureCollection(dimension: number): Promise<void> {
    if (ragReadOnlyExecution()) return this.assertReadOnlyCollection(dimension);
    if (!Number.isSafeInteger(dimension) || dimension <= 0) {
      throw new Error("向量维度无效。");
    }
    const qdrantUrl = normalizeQdrantUrl(ragConfig.qdrantUrl);
    const collection = ragConfig.qdrantCollection;
    const collectionKey = JSON.stringify([qdrantUrl, collection, dimension]);
    if (this.ensuredCollectionKey === collectionKey) {
      return;
    }

    const existingPromise = this.inFlightEnsure.get(collectionKey);
    if (existingPromise) {
      return existingPromise;
    }

    const task = this.ensureCollectionInternal(qdrantUrl, collection, dimension, collectionKey)
      .finally(() => {
        this.inFlightEnsure.delete(collectionKey);
      });
    this.inFlightEnsure.set(collectionKey, task);
    return task;
  }

  /** Generation validates an existing index; explicit indexing remains responsible for creating it. */
  async assertReadOnlyCollection(dimension?: number): Promise<void> {
    return protectRagRead(async () => {
      try {
      const collectionBaseUrl = toCollectionUrl("");
      const response = await this.fetchWithTimeout(collectionBaseUrl, {headers: buildHeaders()});
      if (!response.ok) {
        if (response.status === 404) {
          this.invalidateCollectionCache(collectionBaseUrl);
        }
        await consumeResponseBody(response);
        throw new RagIndexUnavailableError();
      }
      const value = await response.json() as {result?: {config?: {params?: {vectors?: {size?: number}}};
        payload_schema?: Record<string, {data_type?: string}>}};
      const actual = value.result?.config?.params?.vectors?.size;
      if (!Number.isSafeInteger(actual) || actual! < 1 || dimension !== undefined && dimension !== actual
        || this.PAYLOAD_INDEX_FIELDS.some(field => value.result?.payload_schema?.[field]?.data_type !== "keyword")) {
        throw new RagIndexUnavailableError();
      }
      } catch (error) {throw error instanceof RagIndexUnavailableError ? error : new RagIndexUnavailableError(error);}
    });
  }

  async upsertPoints(points: QdrantPoint[]): Promise<void> {
    if (points.length === 0) {
      return;
    }
    const startedAt = Date.now();
    const batches = this.splitPointBatches(points);
    this.logInfo("Upsert points start.", {
      totalPoints: points.length,
      batches: batches.length,
      timeoutMs: ragConfig.qdrantTimeoutMs,
      upsertMaxBytes: ragConfig.qdrantUpsertMaxBytes,
    });
    await runWithConcurrency(batches, ragConfig.qdrantUpsertConcurrency, async (batch, index) => {
      await this.upsertPointBatchAdaptive(batch, {
        batchIndex: index + 1,
        totalBatches: batches.length,
        depth: 0,
      });
    });
    this.logInfo("Upsert points finished.", {
      totalPoints: points.length,
      batches: batches.length,
      elapsedMs: Date.now() - startedAt,
    });
  }

  async deletePoints(pointIds: string[]): Promise<void> {
    if (pointIds.length === 0) {
      return;
    }
    const startedAt = Date.now();
    const qdrantUrl = normalizeQdrantUrl(ragConfig.qdrantUrl);
    const collection = ragConfig.qdrantCollection;
    const collectionBaseUrl = toCollectionBaseUrl(qdrantUrl, collection);
    const response = await this.fetchWithTimeout(`${collectionBaseUrl}/points/delete?wait=true`, {
      method: "POST",
      headers: buildHeaders(),
      body: JSON.stringify({
        points: pointIds,
      }),
    });
    if (response.status === 404) {
      await consumeResponseBody(response);
      this.invalidateCollectionCache(collectionBaseUrl);
      this.logInfo("Collection not found during deletePoints; treating delete as idempotent.", {
        collection,
        points: pointIds.length,
      });
      return;
    }
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Qdrant 请求失败(${response.status})：${text}`);
    }
    await consumeResponseBody(response);
    this.logInfo("Delete points finished.", {
      points: pointIds.length,
      elapsedMs: Date.now() - startedAt,
    });
  }

  async search(vector: number[], limit: number, filter: VectorSearchFilter): Promise<VectorSearchResult[]> {
    if (vector.length === 0 || limit <= 0) {
      return [];
    }
    const must: Array<Record<string, unknown>> = [
      {
        key: "tenantId",
        match: { value: filter.tenantId },
      },
    ];
    if (filter.novelId) {
      must.push({
        key: "novelId",
        match: { value: filter.novelId },
      });
    }
    if (filter.worldId) {
      must.push({
        key: "worldId",
        match: { value: filter.worldId },
      });
    }
    if (filter.ownerTypes && filter.ownerTypes.length > 0) {
      must.push({
        key: "ownerType",
        match: { any: filter.ownerTypes },
      });
    }
    if (filter.ownerIds && filter.ownerIds.length > 0) {
      must.push({
        key: "ownerId",
        match: { any: filter.ownerIds },
      });
    }
    for (const [key, values] of Object.entries(filter.facets ?? {})) {
      const normalizedValues = Array.from(new Set((values ?? []).map((item) => item.trim()).filter(Boolean)));
      if (normalizedValues.length === 0) {
        continue;
      }
      must.push({
        key,
        match: { any: normalizedValues },
      });
    }

    const response = await this.request<{
      result?: Array<{ id: string; score: number; payload?: QdrantPayload }>;
    }>(toCollectionUrl("/points/search"), {
      method: "POST",
      body: JSON.stringify({
        vector,
        limit,
        with_payload: true,
        filter: {
          must,
        },
      }),
    });
    return (response.result ?? [])
      .filter((item) => item.payload)
      .map((item) => ({
        id: String(item.id),
        score: item.score,
        payload: item.payload as QdrantPayload,
      }));
  }

  async healthCheck(): Promise<{ ok: boolean; detail?: string }> {
    try {
      const response = await this.fetchWithTimeout(`${normalizeQdrantUrl(ragConfig.qdrantUrl)}/healthz`, {
        headers: buildHeaders(),
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`Qdrant health check failed(${response.status})：${text}`);
      }
      await consumeResponseBody(response);
      return { ok: true };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : "qdrant health check failed" };
    }
  }
}
