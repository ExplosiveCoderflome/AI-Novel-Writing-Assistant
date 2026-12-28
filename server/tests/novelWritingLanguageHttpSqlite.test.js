const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { initializeTemporarySqliteDatabase } = require("./testInfrastructure/tempSqliteDatabase.cjs");

async function listen(t, server) {
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test("writing language survives real HTTP, model transport and isolated SQLite persistence", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "anw-writing-language-http-"));
  const envFile = path.join(directory, "fixture.env");
  fs.writeFileSync(envFile, "");
  const requests = [];
  let recommendation;
  let englishRecommendation;
  let textReply;
  const scriptedReplies = [];
  const upstreamUrl = await listen(t, http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, "Bearer synthetic-model-key");
    const payload = JSON.parse(body);
    requests.push(payload);
    const defaultRecommendation = JSON.stringify(payload.messages).includes("genre_en_")
      ? englishRecommendation
      : recommendation;
    const reply = {
      id: `synthetic-${requests.length}`, object: "chat.completion", created: 1, model: "synthetic-language-model",
      choices: [{ index: 0, message: { role: "assistant", content: scriptedReplies.shift() ?? textReply ?? JSON.stringify(defaultRecommendation) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 60, total_tokens: 160 },
    };
    if (payload.stream) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ ...reply, object: "chat.completion.chunk", choices: [{ index: 0, delta: reply.choices[0].message, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...reply, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
    }
  }));
  const prior = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (/(?:API_KEY|APP_SECRET|AUTH_TOKEN)$/.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    NODE_ENV: "test", AI_NOVEL_RUNTIME: "desktop", AI_NOVEL_DATABASE_MODE: "sqlite",
    AI_NOVEL_APP_DATA_DIR: directory, DOTENV_CONFIG_PATH: envFile, AI_NOVEL_ACCESS_TOKEN: "",
    AI_NOVEL_LOG_CLEANUP_ENABLED: "false", DIRECTOR_NEXT_ENABLED: "true",
    DEEPSEEK_API_KEY: "synthetic-model-key", DEEPSEEK_BASE_URL: `${upstreamUrl}/v1`,
    DEEPSEEK_MODEL: "synthetic-language-model",
  });
  process.env.DATABASE_URL = initializeTemporarySqliteDatabase(directory, "fixture.sqlite", { autoCleanup: true });
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key];
    Object.assign(process.env, prior);
    fs.writeFileSync(path.join(directory, "model-requests.json"), JSON.stringify(requests, null, 2));
  });
  const { prisma } = require("../dist/db/prisma");
  t.after(() => prisma.$disconnect());
  const { ensureSystemResourceStarterData } = require("../dist/services/bootstrap/SystemResourceBootstrapService");
  await ensureSystemResourceStarterData();
  const allGenres = await prisma.novelGenre.findMany();
  const allModes = await prisma.novelStoryMode.findMany();
  const genre = allGenres.find((item) => !item.id.startsWith("genre_en_"));
  const mode = allModes.find((item) => !item.id.startsWith("story_mode_en_"));
  const enGenre = allGenres.find((item) => item.id.startsWith("genre_en_"));
  const enMode = allModes.find((item) => item.id.startsWith("story_mode_en_"));
  assert.ok(genre && mode && enGenre && enMode);
  recommendation = {
    summary: "A synthetic recommendation for a transport test.", genreId: genre.id, genreReason: "Synthetic genre choice.",
    primaryStoryModeId: mode.id, primaryStoryModeReason: "Synthetic story choice.",
    secondaryStoryModeId: null, secondaryStoryModeReason: null, powerSystemMode: "none",
    powerSystemReason: "The synthetic story needs no power system.", caution: null,
  };
  englishRecommendation = {
    ...recommendation,
    genreId: enGenre.id,
    primaryStoryModeId: enMode.id,
  };
  await prisma.modelRouteConfig.upsert({
    where: { taskType: "planner" }, create: { taskType: "planner", provider: "deepseek", model: "synthetic-language-model" },
    update: { provider: "deepseek", model: "synthetic-language-model" },
  });
  const { createApp } = require("../dist/app");
  const base = await listen(t, http.createServer(createApp()));
  const request = async (route, { method = "GET", json, locale = "en" } = {}) => {
    const response = await fetch(base + route, {
      method, headers: { "content-type": "application/json", "accept-language": locale },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    return { status: response.status, body: await response.json() };
  };
  t.diagnostic(`Synthetic local model transport; real Express/SQLite evidence: ${directory}`);

  const english = await request("/api/novels", {
    method: "POST", locale: "zh-CN", json: { title: "作者指定的中文书名 Ω", description: "原始中文资料", writingLanguage: "en", directorVersion: "v1" },
  });
  assert.equal(english.status, 201, JSON.stringify(english.body));
  const id = english.body.data.id;
  assert.equal(english.body.data.writingLanguage, "en");
  assert.equal(english.body.data.title, "作者指定的中文书名 Ω");
  assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id } })).writingLanguage, "en");
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0].messages), /English/);

  const legacy = await request("/api/novels", { method: "POST", locale: "en", json: { title: "Legacy request" } });
  assert.equal(legacy.status, 201, JSON.stringify(legacy.body));
  assert.equal(legacy.body.data.writingLanguage, "zh-CN");

  const generateOutline = async (language, content, locale) => {
    textReply = content;
    const before = requests.length;
    const response = await fetch(`${base}/api/novels/${id}/outline/generate`, {
      method: "POST", headers: { "content-type": "application/json", "accept-language": locale },
      body: JSON.stringify({ provider: "deepseek", model: "synthetic-language-model" }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    const frames = (await response.text()).split("\n\n").filter(line => line.startsWith("data: "))
      .map(line => JSON.parse(line.slice(6)));
    assert.equal(frames.some(frame => frame.type === "error"), false, JSON.stringify(frames));
    assert.equal(frames.find(frame => frame.type === "done").fullContent, content);
    assert.equal(requests.length, before + 1);
    const sent = JSON.stringify(requests.at(-1).messages);
    assert.match(sent, language === "en" ? /Authoritative novel writing language: English/ : /作品创作语言：简体中文/);
    assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id } })).outline, content);
    textReply = undefined;
  };
  await generateOutline("en", "A keeper follows the tide into the abandoned harbor.", "zh-CN");

  const prose = "原始中文正文。Keep this quotation. Ω";
  const chapter = await prisma.chapter.create({ data: { novelId: id, title: "原始章节", order: 1, content: prose } });
  const updated = await request(`/api/novels/${id}`, { method: "PUT", json: { title: "保存标题，不传语言" } });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.writingLanguage, "en");
  for (const locale of ["en", "zh-CN"]) {
    const read = await request(`/api/novels/${id}`, { locale });
    assert.equal(read.status, 200);
    assert.equal(read.body.data.writingLanguage, "en");
    assert.equal(read.body.data.chapters.find(item => item.id === chapter.id).content, prose);
  }
  const changed = await request(`/api/novels/${id}`, { method: "PUT", json: { writingLanguage: "zh-CN" } });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.data.writingLanguage, "zh-CN");
  assert.equal((await prisma.chapter.findUniqueOrThrow({ where: { id: chapter.id } })).content, prose);
  assert.equal(requests.length, 3, "Reading and updating language must not invoke a model");
  await generateOutline("zh-CN", "守灯人循着潮声走进废港。", "en");

  for (const value of ["fr", "EN", "", null]) {
    const invalid = await request(`/api/novels/${id}`, { method: "PUT", json: { writingLanguage: value } });
    assert.equal(invalid.status, 400, JSON.stringify(invalid.body));
    assert.equal(invalid.body.uiDetails[0].key, "validation:writingLanguage");
    assert.deepEqual(invalid.body.uiDetails[0].fieldPath, ["writingLanguage"]);
  }
  const invalidCreate = await request("/api/novels", { method: "POST", json: { title: "Invalid", writingLanguage: "fr" } });
  assert.equal(invalidCreate.status, 400);
  assert.equal(requests.length, 4);
  assert.equal(await prisma.novel.count(), 2);

  const task = await prisma.novelWorkflowTask.create({ data: {
    novelId: id, lane: "auto_director", directorVersion: "v1", status: "running", title: "Synthetic active task",
  } });
  const blocked = await request(`/api/novels/${id}`, { method: "PUT", json: { writingLanguage: "en" } });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.code, "WRITING_LANGUAGE_TASK_ACTIVE");
  assert.equal((await prisma.novel.findUniqueOrThrow({ where: { id } })).writingLanguage, "zh-CN");
  const same = await request(`/api/novels/${id}`, { method: "PUT", json: { writingLanguage: "zh-CN", title: "可继续保存其他资料" } });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.equal((await prisma.novelWorkflowTask.findUniqueOrThrow({ where: { id: task.id } })).status, "running");

  const framing = {
    targetAudience: "Readers who enjoy maritime mysteries", commercialTags: ["harbor", "tides", "search"],
    competingFeel: "A quiet coastal mystery", bookSellingPoint: "The beacon never sleeps.",
    first30ChapterPromise: "Reveal the keeper's secret.",
  };
  const incomplete = { ...framing };
  delete incomplete.first30ChapterPromise;
  scriptedReplies.push(JSON.stringify(incomplete), JSON.stringify(framing));
  const beforeRepair = requests.length;
  const repaired = await request("/api/novels/framing/suggest", {
    method: "POST", locale: "zh-CN", json: {
      title: "作者保留的中文书名", description: "守灯人的秘密", writingLanguage: "en",
      provider: "deepseek", model: "synthetic-language-model",
    },
  });
  assert.equal(repaired.status, 200, JSON.stringify(repaired.body));
  assert.deepEqual(repaired.body.data, framing);
  assert.equal(requests.length, beforeRepair + 2, "The invalid structured response requires one physical model repair");
  assert.match(JSON.stringify(requests.at(-1).messages), /English/);
  assert.match(JSON.stringify(requests.at(-1).messages), /first30ChapterPromise/);
  assert.match(JSON.stringify(requests.at(-1).messages), /Readers who enjoy maritime mysteries/);
  assert.equal(scriptedReplies.length, 0);
});
