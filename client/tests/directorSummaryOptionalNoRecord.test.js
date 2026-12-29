import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as polling from "../src/pages/directorNext/polling.ts";

const { directorPollInterval, resolveDirectorSummaryPollInterval } = polling;
const clientRoot = fileURLToPath(new URL("..", import.meta.url));

async function loadDirectorSummaryApi() {
  const outputPath = path.join(clientRoot, "tests", `.director-summary-optional-${process.pid}-${Date.now()}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  try {
    await build({
      stdin: {
        resolveDir: clientRoot,
        loader: "tsx",
        contents: 'export { getDirectorSummary } from "./src/api/directorNext"; export { apiClient } from "./src/api/client";',
      },
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      alias: { "@": path.join(clientRoot, "src") },
      define: { "import.meta.env": "{}" },
      outfile: outputPath,
      logLevel: "silent",
    });
    return await import(pathToFileURL(outputPath).href);
  } finally {
    fs.rmSync(outputPath, { force: true });
  }
}

function recordingAdapter(respond) {
  const calls = [];
  return {
    calls,
    adapter: async (config) => {
      calls.push(config);
      return respond(config);
    },
  };
}

test("getDirectorSummary asks for the optional lookup so a fresh novel never surfaces as a 404", async () => {
  const { getDirectorSummary, apiClient } = await loadDirectorSummaryApi();
  const recorder = recordingAdapter((config) => ({
    config,
    status: 200,
    statusText: "OK",
    headers: {},
    data: { success: true, data: null, message: "当前没有进行中的创作。" },
  }));
  apiClient.defaults.adapter = recorder.adapter;

  const summary = await getDirectorSummary("novel 1");

  assert.equal(recorder.calls.length, 1);
  const [config] = recorder.calls;
  assert.equal(config.method, "get");
  assert.equal(config.url, "/director-next/novels/novel%201/current");
  assert.deepEqual(config.params, { optional: "1" });
  assert.deepEqual(config.silentErrorStatuses, [404]);
  assert.equal(config.errorPresentation, "inline");
  assert.deepEqual(summary, { success: true, data: null, message: "当前没有进行中的创作。" });
});

test("getDirectorSummary keeps downgrading the legacy 404 response to an empty record", async () => {
  const { getDirectorSummary, apiClient } = await loadDirectorSummaryApi();
  const recorder = recordingAdapter((config) => {
    throw Object.assign(new Error("Request failed with status code 404"), {
      isAxiosError: true,
      config,
      response: {
        status: 404,
        statusText: "Not Found",
        headers: {},
        config,
        data: { success: false, error: "这本小说没有创作记录。" },
      },
    });
  });
  apiClient.defaults.adapter = recorder.adapter;

  const summary = await getDirectorSummary("novel-1");

  assert.equal(recorder.calls.length, 1);
  assert.deepEqual(recorder.calls[0].params, { optional: "1" });
  assert.deepEqual(summary, { success: true, data: null, message: "当前没有进行中的创作。" });
});

test("summary polling stops once the novel is confirmed to have no director record", () => {
  const query = (state) => ({ state });
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: { success: true, data: null, message: "当前没有进行中的创作。" }, error: null, errorUpdateCount: 0 })), false);
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: { success: true, data: { runId: "run-1" } }, error: null, errorUpdateCount: 0 })), 4000);
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: undefined, error: null, errorUpdateCount: 0 })), 4000);
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: { success: true, data: null }, error: { status: 500 }, errorUpdateCount: 1 })), 8000);
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: undefined, error: { status: 500 }, errorUpdateCount: 1 })), 8000);
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: undefined, error: { status: 404 }, errorUpdateCount: 1 })), false);
  assert.equal(resolveDirectorSummaryPollInterval(query({ data: undefined, error: null, errorUpdateCount: 0 })), directorPollInterval(null, 0));
});

test("DirectorNovelPage stops the summary poll once the novel is confirmed to have no director record", () => {
  const source = fs.readFileSync(path.join(clientRoot, "src/pages/directorNext/DirectorNovelPage.tsx"), "utf8");
  const summaryQuery = source.match(/const summaryQuery = useQuery\(\{[^\n]*\}\);/u)?.[0] ?? "";
  assert.ok(summaryQuery.length > 0, "summaryQuery declaration should be found");
  assert.match(summaryQuery, /refetchInterval:\s*resolveDirectorSummaryPollInterval\b/u);
  assert.doesNotMatch(summaryQuery, /refetchInterval:\s*poll\b/u);
});

test("MobileTaskPanel stops the summary poll once the novel is confirmed to have no director record", () => {
  const source = fs.readFileSync(path.join(clientRoot, "src/mobile/terminal/MobileTaskPanel.tsx"), "utf8");
  assert.match(source, /import\s*\{[^}]*\bresolveDirectorSummaryPollInterval\b[^}]*\}\s*from\s*["'][^"']*pages\/directorNext\/polling["']/u);
  const summaryQuery = source.match(/const query = useQuery\(\{ queryKey: queryKeys\.directorNext\.summary\(novelId\)[^\n]*\}\);/u)?.[0] ?? "";
  assert.ok(summaryQuery.length > 0, "MobileTaskPanel summary query declaration should be found");
  assert.match(summaryQuery, /refetchInterval:\s*resolveDirectorSummaryPollInterval\b/u);
  assert.doesNotMatch(summaryQuery, /refetchInterval:\s*5000\b/u);
});
