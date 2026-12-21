import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import {usesOpeningRetry} from "../src/pages/novels/autoDirector/recovery/index.ts";

test("pre-book V1 failures use workflow resume and V2 failures use opening retry", () => {
  assert.equal(usesOpeningRetry({meta: {directorVersion: "v1"}}, "v2"), false);
  assert.equal(usesOpeningRetry({meta: {directorVersion: "v2"}}, "v1"), true);
  assert.equal(usesOpeningRetry(null, "v1"), false);
  assert.equal(usesOpeningRetry(null, "v2"), true);
  for (const directorVersion of ["v1", "v2"]) {
    assert.equal(usesOpeningRetry({meta: {directorVersion}, resumeTarget: {novelId: "saved-book"}}, "v2"), false);
  }
});

const read = path => readFileSync(new URL("../src/" + path, import.meta.url), "utf8");

test("book setup and follow-up share the model picker and isolate generic workflow resume", () => {
  const stage = read("pages/novels/autoDirector/StageCandidates.tsx");
  const controller = read("pages/novels/autoDirector/useAutoDirectorCreateController.ts");
  const detail = read("pages/autoDirectorFollowUps/components/AutoDirectorFollowUpDetail.tsx");
  assert.match(stage, /controller.needsOpeningRetry[\s\S]*?<OpeningRetryPanel/);
  assert.match(stage, /onConfirmAndContinue=\{controller.isV2Opening \? undefined/);
  assert.match(controller, /if \(!taskId \|\| isV2Opening\)[\s\S]*?return continueNovelWorkflow/);
  assert.match(controller, /needsOpeningRetry = isV2Opening && directorTask\?\.meta\?\.openingRetry === true/);
  assert.doesNotMatch(controller, /pendingManualRecovery|retryOriginalDirectorOpening/);
  assert.match(detail, /detail.openingRetry && detail.directorTaskId === selectedItem.directorTaskId[\s\S]*?<OpeningRetryPanel/);
});

test("model picker sends the displayed provider, rejects disabled options and refreshes on conflicts", async () => {
  const ts = createRequire(import.meta.url)("typescript-legacy");
  const code = ts.transpileModule(read("components/autoDirector/OpeningRetryPanel.tsx"), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React,
  } }).outputText;
  const options = ["original", "current", "route"].map((source, i) => ({
    source, provider: ["ollama", "gateway", "planner"][i], model: "same", temperature: 0.4,
    providerName: source, unavailable: i ? null : "disabled",
  }));
  let mutation, submitted, refreshed = 0;
  const invalidated = [], buttons = {}, exports = {};
  const modules = {
    "@/api/queryKeys": { queryKeys: { settings: { llmSelection: [] } } },
    "@/api/novelDirector": { retryOriginalDirectorOpening: (task, request) => { submitted = { task, ...request }; } },
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/toast": { toast: { success() {} } },
    "@/components/layout/demo/DemoRuntime": { useDemoSession: () => null },
    "@/hooks/useDirectorBudgetRecovery": {
      isDirectorBudgetExhausted: message => Boolean(message),
      useDirectorBudgetRecovery: config => ({ canRaiseBudget: true, recover: config.onRetry }),
    },
    "@/i18n": { useTranslation: () => ({ t: key => key }) },
    "@tanstack/react-query": {
      useQueryClient: () => ({ invalidateQueries: ({ queryKey }) => invalidated.push(queryKey[0]) }),
      useQuery: config => config.enabled === false ? {} : {
        data: { failedCommandId: "failure", options }, fetchStatus: "idle", refetch: () => refreshed++,
      },
      useMutation: config => { mutation = config; return { mutate: config.mutationFn }; },
    },
  };
  const React = { createElement(type, props, label) { if (type === "button") buttons[label] = props; } };
  vm.runInNewContext(code, { exports, React, require: key => modules[key] ?? {} });
  exports.OpeningRetryPanel({ taskId: "task", lastError: "output_budget_exhausted" });
  assert.equal(buttons.disableDeepThinkingAndRetry, undefined);
  assert.equal(buttons.retryOpeningOriginal.disabled, true);
  await assert.rejects(mutation.mutationFn(options[0]));
  assert.equal(submitted, undefined);
  assert.equal(buttons.retryOpeningRoute.variant, "default");
  for (const [label, option] of [["retryOpeningCurrent", options[1]], ["retryOpeningRoute", options[2]]]) {
    await buttons[label].onClick();
    assert.deepEqual(submitted, { task: "task", failedCommandId: "failure", source: option.source,
      provider: option.provider, model: option.model, temperature: option.temperature });
  }
  mutation.onError(new Error("409"));
  assert.equal(refreshed, 1);
  await mutation.onSuccess();
  assert.deepEqual(invalidated.sort(), ["auto-director-follow-ups", "tasks"]);
  options[0].unavailable = null;
  exports.OpeningRetryPanel({ taskId: "task", lastError: "output_budget_exhausted" });
  assert.equal(buttons.retryOpeningOriginal.variant, "default");
  buttons.increaseTheOutputLimitAndRetry.onClick();
  assert.equal(submitted.source, "original");
  assert.equal(submitted.provider, "ollama");
});
