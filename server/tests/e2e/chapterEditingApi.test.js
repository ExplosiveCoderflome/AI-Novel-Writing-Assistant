const test = require("node:test");
const assert = require("node:assert/strict");
const { createApiFixture } = require("./isolatedApi.cjs");

function client(url, token) {
  return async (method, route, status, body) => {
    const response = await fetch(url + route, {
      method, redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, method + " " + route + ": " + JSON.stringify(result).slice(0, 500));
    assert.equal(result.success, status < 400);
    return result;
  };
}

test("the API preserves saved prose and its lock across stale writes and a process restart", async t => {
  const { bookId, withServer } = createApiFixture(t);
  const chapters = "/api/novels/" + bookId + "/chapters";
  const original = "第一行。\r\n第二行。";
  const content = "作者保留的正文。";

  const locked = await withServer(async (url, token) => {
    const guest = client(url);
    assert.equal((await guest("GET", "/api/health", 200)).data.status, "ok");
    assert.equal((await guest("GET", chapters, 401)).code, "ACCESS_TOKEN_REQUIRED");
    const request = client(url, token);
    const { data: created } = await request("POST", chapters, 201, { title: "第一章", order: 1, content: original });
    const chapter = chapters + "/" + created.id;
    const { data: renamed } = await request("PUT", chapter, 200, { title: "雨夜", expectedUpdatedAt: created.updatedAt });
    assert.notEqual(renamed.updatedAt, created.updatedAt);
    await request("PUT", chapter, 409, {
      title: "旧标题", content, expectedContent: original, expectedUpdatedAt: created.updatedAt,
    });
    const { data: saved } = await request("PUT", chapter, 200, {
      content, expectedContent: "第一行。\n第二行。", expectedUpdatedAt: created.updatedAt,
    });
    assert.equal(saved.title, "雨夜");
    assert.equal(saved.content, content);
    await request("PUT", chapter, 409, { content: "过期窗口的修改", expectedContent: original });
    const { data } = await request("PATCH", chapter + "/provenance", 200, { locked: true, expectedUpdatedAt: saved.updatedAt });
    assert.equal(data.authorProvenance, "human_locked");
    return data;
  });

  await withServer(async (url, token) => {
    const request = client(url, token);
    const chapter = chapters + "/" + locked.id;
    await request("PUT", chapter, 409, { content: "锁定后的修改", expectedContent: content });
    const { data } = await request("GET", chapters, 200);
    assert.equal(data.length, 1);
    assert.equal(data[0].id, locked.id);
    assert.equal(data[0].title, "雨夜");
    assert.equal(data[0].content, content);
    assert.equal(data[0].authorProvenance, "human_locked");
    assert.equal(data[0].updatedAt, locked.updatedAt);

    const { data: unlocked } = await request("PATCH", chapter + "/provenance", 200, {
      locked: false, expectedUpdatedAt: locked.updatedAt,
    });
    assert.equal(unlocked.authorProvenance, "human_edited");
    const { data: resumed } = await request("PUT", chapter, 200, { content: "解锁后继续写。", expectedContent: content });
    assert.equal(resumed.content, "解锁后继续写。");
  });
});
