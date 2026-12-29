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
