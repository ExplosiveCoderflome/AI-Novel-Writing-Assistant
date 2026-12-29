const test = require("node:test");
const assert = require("node:assert/strict");
const { ragConfig } = require("../dist/config/rag");
const { VectorStoreService } = require("../dist/services/rag/VectorStoreService");

function withRagConfigAndFetch(t, fetchImpl) {
  const originalFetch = global.fetch;
  const originalUrl = ragConfig.qdrantUrl;
  const originalCollection = ragConfig.qdrantCollection;
  global.fetch = fetchImpl;
  t.after(() => {
    global.fetch = originalFetch;
    ragConfig.qdrantUrl = originalUrl;
    ragConfig.qdrantCollection = originalCollection;
  });
}

test("VectorStoreService: switching embedding model with same dimension ensures and creates the new Qdrant collection", async (t) => {
  const existingCollections = new Set(["ai_novel_rag_model_a_kb_v1"]);
  const createdCollections = [];
  const indexedCollections = [];

  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/collections\/([^/]+)(\/index)?$/);
    if (!match) {
      return new Response("unexpected", { status: 500 });
    }
    const collection = match[1];
    const isIndex = Boolean(match[2]);

    if (isIndex && method === "PUT") {
      indexedCollections.push(collection);
      return Response.json({ status: "ok" });
    }
    if (method === "GET") {
      if (!existingCollections.has(collection)) {
        return new Response(
          JSON.stringify({ status: { error: `Not found: Collection \`${collection}\` doesn't exist!` } }),
          { status: 404 },
        );
      }
      return Response.json({ result: { config: { params: { vectors: { size: 1024 } } } } });
    }
    if (method === "PUT") {
      existingCollections.add(collection);
      createdCollections.push({ collection, body: JSON.parse(init.body) });
      return Response.json({ status: "ok" });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "ai_novel_rag_model_a_kb_v1";

  // 1. Existing collection with dimension 1024 is ensured and cached
  await service.ensureCollection(1024);
  assert.equal(createdCollections.length, 0);
  const firstIndexCount = indexedCollections.length;
  assert.ok(firstIndexCount > 0);

  // 2. Repeated call with identical url + collection + dimension hits cache
  await service.ensureCollection(1024);
  assert.equal(indexedCollections.length, firstIndexCount);

  // 3. Switching to a new embedding model with the SAME dimension (1024) must create the new collection
  ragConfig.qdrantCollection = "ai_novel_rag_siliconflow_baai_bge_m3_kb_v1";
  await service.ensureCollection(1024);

  assert.equal(createdCollections.length, 1);
  assert.equal(createdCollections[0].collection, "ai_novel_rag_siliconflow_baai_bge_m3_kb_v1");
  assert.deepEqual(createdCollections[0].body, {
    vectors: { size: 1024, distance: "Cosine" },
  });
  assert.ok(indexedCollections.includes("ai_novel_rag_siliconflow_baai_bge_m3_kb_v1"));
});

test("VectorStoreService: switching qdrantUrl with identical collection name and dimension re-ensures on the new instance", async (t) => {
  const createdTargets = [];

  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/index") && method === "PUT") {
      return Response.json({ status: "ok" });
    }
    if (method === "GET") {
      if (parsed.origin === "http://127.0.0.1:6333") {
        return Response.json({ result: { config: { params: { vectors: { size: 1024 } } } } });
      }
      return new Response("not found", { status: 404 });
    }
    if (method === "PUT") {
      createdTargets.push(parsed.origin + parsed.pathname);
      return Response.json({ status: "ok" });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "shared_kb_v1";
  await service.ensureCollection(1024);
  assert.deepEqual(createdTargets, []);

  ragConfig.qdrantUrl = "http://127.0.0.1:6334";
  await service.ensureCollection(1024);
  assert.deepEqual(createdTargets, ["http://127.0.0.1:6334/collections/shared_kb_v1"]);
});

test("VectorStoreService: concurrent ensureCollection deduplicates creation and handles external 409 conflict cleanly", async (t) => {
  let getCount = 0;
  let putCount = 0;
  let simulateExternalRace = false;

  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/index") && method === "PUT") {
      return Response.json({ status: "ok" });
    }
    if (method === "GET") {
      getCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (simulateExternalRace && getCount > 1) {
        return Response.json({ result: { config: { params: { vectors: { size: 768 } } } } });
      }
      return new Response("not found", { status: 404 });
    }
    if (method === "PUT") {
      putCount += 1;
      if (simulateExternalRace) {
        return new Response("already exists", { status: 409 });
      }
      return Response.json({ status: "ok" });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "concurrent_kb_v1";

  await Promise.all([
    service.ensureCollection(768),
    service.ensureCollection(768),
    service.ensureCollection(768),
  ]);
  assert.equal(getCount, 1);
  assert.equal(putCount, 1);

  // External 409 race on another collection re-checks dimension and succeeds
  getCount = 0;
  putCount = 0;
  simulateExternalRace = true;
  ragConfig.qdrantCollection = "raced_kb_v1";
  await service.ensureCollection(768);
  assert.equal(putCount, 1);
  assert.equal(getCount, 2);
});

test("VectorStoreService: deletePoints treats missing collection 404 as idempotent and invalidates cache; upsert 404 self-heals on next ensureCollection", async (t) => {
  let collectionExists = true;
  let createCalls = 0;

  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/index") && method === "PUT") {
      return Response.json({ status: "ok" });
    }
    if (parsed.pathname.endsWith("/points/delete") && method === "POST") {
      if (!collectionExists) {
        return new Response(JSON.stringify({ status: { error: "Not found: Collection doesn't exist" } }), { status: 404 });
      }
      return Response.json({ status: "ok" });
    }
    if (parsed.pathname.endsWith("/points") && method === "PUT") {
      if (!collectionExists) {
        return new Response(JSON.stringify({ status: { error: "Not found: Collection doesn't exist" } }), { status: 404 });
      }
      return Response.json({ status: "ok" });
    }
    if (method === "GET") {
      return collectionExists
        ? Response.json({ result: { config: { params: { vectors: { size: 512 } } } } })
        : new Response("not found", { status: 404 });
    }
    if (method === "PUT") {
      collectionExists = true;
      createCalls += 1;
      return Response.json({ status: "ok" });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "self_heal_kb_v1";

  await service.ensureCollection(512);
  assert.equal(createCalls, 0);

  // External deletion of the collection while server stays running
  collectionExists = false;

  // deletePoints should succeed idempotently on 404 and clear cached ensuredCollectionKey
  await service.deletePoints(["pt-1"]);

  // Next ensureCollection must detect missing collection and recreate it
  await service.ensureCollection(512);
  assert.equal(createCalls, 1);

  // Drop again and verify upsertPoints 404 invalidates cache so subsequent ensureCollection recreates it
  collectionExists = false;
  await assert.rejects(
    () => service.upsertPoints([{
      id: "pt-2",
      vector: [0.1],
      payload: { tenantId: "default", ownerType: "knowledge_document", ownerId: "doc-1", chunkText: "x", chunkHash: "h", chunkOrder: 0 },
    }]),
    /404/,
  );
  await service.ensureCollection(512);
  assert.equal(createCalls, 2);
});

test("VectorStoreService: ensurePayloadIndexes 404 rejects ensureCollection and does not cache the deleted collection", async (t) => {
  let collectionExists = false;
  let createCalls = 0;
  let indexAttempts = 0;

  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/index") && method === "PUT") {
      indexAttempts += 1;
      if (indexAttempts === 1) {
        collectionExists = false;
        return new Response("collection disappeared", { status: 404 });
      }
      return Response.json({ status: "ok" });
    }
    if (method === "GET") {
      return collectionExists
        ? Response.json({ result: { config: { params: { vectors: { size: 384 } } } } })
        : new Response("not found", { status: 404 });
    }
    if (method === "PUT") {
      collectionExists = true;
      createCalls += 1;
      return Response.json({ status: "ok" });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "vanishing_index_kb_v1";

  await assert.rejects(() => service.ensureCollection(384), /404/);
  assert.equal(createCalls, 1);

  // Cache must not be poisoned; next call detects missing collection and recreates it
  await service.ensureCollection(384);
  assert.equal(createCalls, 2);
});

test("VectorStoreService: assertReadOnlyCollection 404 invalidates cache so next ensureCollection recreates", async (t) => {
  let collectionExists = true;
  let createCalls = 0;
  let getCalls = 0;

  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/index") && method === "PUT") {
      return Response.json({ status: "ok" });
    }
    if (method === "GET") {
      getCalls += 1;
      return collectionExists
        ? Response.json({ result: { config: { params: { vectors: { size: 768 } } } } })
        : new Response("not found", { status: 404 });
    }
    if (method === "PUT") {
      collectionExists = true;
      createCalls += 1;
      return Response.json({ status: "ok" });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "readonly_404_kb_v1";

  await service.ensureCollection(768);
  assert.equal(createCalls, 0);
  const getsAfterEnsure = getCalls;

  // External deletion while the process still holds an ensured-collection cache
  collectionExists = false;
  await assert.rejects(
    () => service.assertReadOnlyCollection(768),
    (error) => error?.name === "RagIndexUnavailableError" || /知识库索引尚未就绪/.test(String(error?.message ?? error)),
  );

  // Without cache invalidation, ensureCollection would skip the GET and leave the missing collection unrecreated
  await service.ensureCollection(768);
  assert.equal(createCalls, 1);
  assert.ok(getCalls > getsAfterEnsure);
});

test("VectorStoreService: stale 404 from previous collection does not evict new collection cache and trailing slashes normalize", async (t) => {
  let releaseOldDelete;
  const oldDeleteGate = new Promise((resolve) => {
    releaseOldDelete = resolve;
  });
  let oldDeleteStartedResolve;
  const oldDeleteStarted = new Promise((resolve) => {
    oldDeleteStartedResolve = resolve;
  });

  let releaseOldUpsert;
  const oldUpsertGate = new Promise((resolve) => {
    releaseOldUpsert = resolve;
  });
  let oldUpsertStartedResolve;
  const oldUpsertStarted = new Promise((resolve) => {
    oldUpsertStartedResolve = resolve;
  });

  let newCollectionGetCount = 0;
  let newCollectionIndexCount = 0;
  const seenUrls = [];

  withRagConfigAndFetch(t, async (url, init = {}) => {
    seenUrls.push(url);
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname.startsWith("/collections/old_kb_v1/points/delete") && method === "POST") {
      oldDeleteStartedResolve();
      await oldDeleteGate;
      return new Response("old collection gone", { status: 404 });
    }
    if (parsed.pathname.startsWith("/collections/old_kb_v1/points") && method === "PUT") {
      oldUpsertStartedResolve();
      await oldUpsertGate;
      return new Response("old collection gone", { status: 404 });
    }
    if (parsed.pathname.startsWith("/collections/new_kb_v1/index") && method === "PUT") {
      newCollectionIndexCount += 1;
      return Response.json({ status: "ok" });
    }
    if (parsed.pathname === "/collections/new_kb_v1" && method === "GET") {
      newCollectionGetCount += 1;
      return Response.json({ result: { config: { params: { vectors: { size: 256 } } } } });
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333///";
  ragConfig.qdrantCollection = "old_kb_v1";

  const oldDeletePromise = service.deletePoints(["old-1"]);
  await oldDeleteStarted;

  const oldUpsertPromise = service.upsertPoints([{
    id: "old-2",
    vector: [0.2],
    payload: { tenantId: "default", ownerType: "knowledge_document", ownerId: "doc-1", chunkText: "x", chunkHash: "h", chunkOrder: 0 },
  }]);
  await oldUpsertStarted;

  // Switch to new collection with different trailing slash format and ensure it
  ragConfig.qdrantUrl = "http://127.0.0.1:6333/";
  ragConfig.qdrantCollection = "new_kb_v1";
  await service.ensureCollection(256);
  assert.equal(newCollectionGetCount, 1);
  assert.ok(newCollectionIndexCount > 0);

  // Release stale 404s from old_kb_v1
  releaseOldDelete();
  releaseOldUpsert();
  await oldDeletePromise;
  await assert.rejects(() => oldUpsertPromise, /404/);

  // Cache for new_kb_v1 must still be valid (including normalized URL without trailing slash)
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  await service.ensureCollection(256);
  assert.equal(newCollectionGetCount, 1);
  assert.ok(seenUrls.every((u) => !u.includes("6333//")));
});

test("VectorStoreService: invalid dimensions throw without issuing network calls", async (t) => {
  let fetchCalls = 0;
  withRagConfigAndFetch(t, async () => {
    fetchCalls += 1;
    return Response.json({ status: "ok" });
  });

  const service = new VectorStoreService();
  for (const dim of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
    await assert.rejects(() => service.ensureCollection(dim), /向量维度无效/);
  }
  assert.equal(fetchCalls, 0);
});

test("VectorStoreService: unread response bodies are cancelled on 404, 409, and 200 branches", async (t) => {
  const cancelledLabels = [];
  function trackedResponse(label, status, bodyText = "") {
    let cancelled = false;
    const stream = new ReadableStream({
      start(controller) {
        if (bodyText) {
          controller.enqueue(new TextEncoder().encode(bodyText));
        }
        controller.close();
      },
      cancel() {
        cancelled = true;
        cancelledLabels.push(label);
      },
    });
    const res = new Response(stream, { status });
    res._isCancelled = () => cancelled;
    return res;
  }

  let getCalls = 0;
  let deleteCalls = 0;
  withRagConfigAndFetch(t, async (url, init = {}) => {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    if (parsed.pathname === "/healthz" && method === "GET") {
      return trackedResponse("health-200", 200, "ok");
    }
    if (parsed.pathname.endsWith("/index") && method === "PUT") {
      return trackedResponse("index-200", 200, '{"status":"ok"}');
    }
    if (parsed.pathname.endsWith("/points/delete") && method === "POST") {
      deleteCalls += 1;
      return deleteCalls === 1
        ? trackedResponse("delete-404", 404, "missing")
        : trackedResponse("delete-200", 200, '{"status":"ok"}');
    }
    if (method === "GET") {
      getCalls += 1;
      if (getCalls === 1) {
        return trackedResponse("get-404", 404, "missing");
      }
      if (getCalls === 2) {
        return Response.json({ result: { config: { params: { vectors: { size: 128 } } } } });
      }
      return trackedResponse("get-404-second", 404, "missing");
    }
    if (method === "PUT") {
      return getCalls === 1
        ? trackedResponse("create-409", 409, "exists")
        : trackedResponse("create-200", 200, '{"status":"ok"}');
    }
    return new Response("unexpected", { status: 500 });
  });

  const service = new VectorStoreService();
  ragConfig.qdrantUrl = "http://127.0.0.1:6333";
  ragConfig.qdrantCollection = "body_drain_1";
  await service.ensureCollection(128);

  ragConfig.qdrantCollection = "body_drain_2";
  await service.ensureCollection(128);

  await service.deletePoints(["p1"]);
  await service.deletePoints(["p2"]);
  const health = await service.healthCheck();
  assert.deepEqual(health, { ok: true });

  for (const expected of ["get-404", "create-409", "index-200", "get-404-second", "create-200", "delete-404", "delete-200", "health-200"]) {
    assert.ok(cancelledLabels.includes(expected), `expected response body "${expected}" to be cancelled`);
  }
});
