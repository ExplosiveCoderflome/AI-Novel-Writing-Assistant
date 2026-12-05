import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

test("the cockpit and follow-up filters translate in place and dispatch the original action and section", async () => {
  const client = fileURLToPath(new URL("..", import.meta.url));
  const output = path.join(client, "tests", `.cockpit-locale-${process.pid}.mjs`);
  const { JSDOM } = createRequire(new URL("../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
  const restore = [];
  let app;

  try {
    for (const [key, value] of Object.entries({
      document: dom.window.document, window: dom.window, navigator: dom.window.navigator,
      HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
      restore.push(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
    await build({
      stdin: { loader: "tsx", resolveDir: client, contents: `
        import React, { act } from "react";
        import { createRoot } from "react-dom/client";
        import { renderToStaticMarkup } from "react-dom/server";
        import { setLocale } from "./src/i18n";
        import { DirectorEventProjectionService } from "../server/src/services/novel/director/runtime/DirectorEventProjectionService";
        import DirectorRuntimeProjectionCard from "./src/components/autoDirector/DirectorRuntimeProjectionCard";
        import ApprovalPoints from "./src/components/autoDirector/AutoDirectorApprovalPointMultiSelect";
        import AICockpit from "./src/components/autoDirector/AICockpit";
        import { AutoDirectorFollowUpOverviewCards } from "./src/pages/autoDirectorFollowUps/components/AutoDirectorFollowUpOverview";
        import { buildPrimaryAction, buildUserHeadline, buildDetail, buildUserReason }
          from "../server/src/services/novel/director/projections/DirectorBookAutomationProjectionModel";

        import { resolveAutoDirectorFollowUpReason }
          from "../server/src/services/task/autoDirectorFollowUps/autoDirectorFollowUpReasonResolver";
        import { presentDirectorLabel } from "./src/lib/directorPresentation";
        const approvalDraft = ["character_setup_ready"];
        const followUp = resolveAutoDirectorFollowUpReason({ status: "waiting_approval", checkpointType: "chapter_batch_ready", executionScopeLabel: "作者选定的章节" });
        const task = { id: "director-1", checkpointType: "replan_required" };
        const context = { novelId: "novel-1", status: "waiting_approval", task, runtimeProjection: null };
        const metadata = {};
        const action = buildPrimaryAction(context);
        const detail = buildDetail(context, metadata);
        const usage = { llmCallCount: 1, totalTokens: 1234, promptTokens: 1000, completionTokens: 234, durationMs: 62000 };
        const legacyAction = { ...action, label: "历史专用操作", labelUiMessage: { key: "unknown:legacy" } };
        const projection = {
          ...context, primaryAction: action, displayState: "needs_confirmation",
          focusNovel: { title: "作者原稿" }, userHeadline: buildUserHeadline(context, metadata),
          userReason: buildUserReason({ ...context, detail }, metadata), uiMessages: metadata,
          circuitBreaker: { status: "open", recoveryAction: "switch_model", message: "供应商原始诊断 #47" },
          workerHealth: { derivedState: "auto_recovering", message: "工作进程外部诊断", queuedCommandCount: 0,
            runningCommandCount: 0, leasedCommandCount: 0, staleCommandCount: 1 },
          artifactSummary: { affectedChapterCount: 1, recentStaleArtifacts: [{}, {}],
            byType: [{ artifactType: "chapter_draft", activeCount: 1, totalCount: 1 }] },
          usageSummary: usage, promptUsage: [{ ...usage, promptAssetKey: "chapter.draft.write" }],
          timeline: [{ id: "e1", type: "event", title: "用户历史记录", occurredAt: "2026-07-31T13:35:20Z" }],
        };
        export function progressViews() {
          const snapshot = {
            runId: "run-1", novelId: "novel-1", policy: { mode: "run_until_gate" }, updatedAt: "2026-07-31T13:00:00Z",
            steps: ["succeeded", "waiting_approval", "failed"].map((status, index) => ({
              nodeKey: "story_macro", status, label: "分段原文", startedAt: "2026-07-31T13:00:0" + index + "Z"
            })),
            artifacts: [{ artifactType: "repair_ticket", status: "stale", protectedUserContent: true }], events: [],
          };
          const service = new DirectorEventProjectionService();
          const runtime = service.buildSnapshotProjection(snapshot);
          const withChapters = service.buildSnapshotProjection({ ...snapshot, lastWorkspaceAnalysis: { inventory: {
            approvedChapterCount: 1, draftedChapterCount: 2, pendingRepairChapterCount: 1, chapterCount: 3,
            missingArtifactTypes: [], staleArtifacts: [], protectedUserContentArtifacts: [], needsRepairArtifacts: [],
          } } });
          const empty = service.buildSnapshotProjection({ ...snapshot, steps: [], artifacts: [] });
          const cockpit = result => renderToStaticMarkup(<AICockpit projection={{ ...projection,
            progressSummary: result.progressSummary, progressSummaryParts: result.progressSummaryParts }} />);
          const card = result => renderToStaticMarkup(<DirectorRuntimeProjectionCard projection={result}/>);
          return { cockpit: cockpit(runtime), empty: cockpit(empty), phases: card(runtime), chapters: card(withChapters),
            raw: runtime.progressSummary, rawExplanation: withChapters.progressBreakdown.explanation,
            legacy: cockpit({ progressSummary: "作者保存的历史进展" }),
            legacyDetail: card({ ...runtime, progressBreakdown: { ...runtime.progressBreakdown,
              explanationUiMessage: undefined, explanation: "保留历史分解" } }) };
        }
        export async function mount() {
          const dispatched = [], sections = [], approvalChanges = [];
          const runtime = { recentEvents: [], status: "running", policyMode: "auto_safe_scope",
            qualityDebtSummary: { deferredChapterCount: 2, deferredChapterOrders: [2, 5] },
            qualityBudgetSummary: { currentChapterOrder: 3, patchRepairUsed: 1, chapterRewriteUsed: 0, windowReplanUsed: 0,
              nextAction: "defer_and_continue", nextActionLabel: "登记为质量待回收并继续后续章节" } };
          const runtimeBaseline = JSON.stringify(runtime);
          const root = createRoot(document.getElementById("root"));
          const baseline = JSON.stringify(projection);
          const render = (actionChoice = action) => act(() => root.render(<>
            <AICockpit projection={actionChoice === action ? projection : { ...projection, primaryAction: actionChoice }}
              onAction={(p,a) => dispatched.push([p,a])}/>
            <DirectorRuntimeProjectionCard projection={runtime}/>
            <ApprovalPoints value={approvalDraft} onChange={next => approvalChanges.push(next)}/>
            <AutoDirectorFollowUpOverviewCards overview={{ countersByReason: { replan_required: 1 } }}
              activeSection="pending" list={null} onSectionChange={section=>sections.push(section)}/>
          </>));
          await setLocale("zh-CN");
          await render();
          return { projection, action, dispatched, sections, render, legacyAction, baseline,
            approvalDraft, approvalChanges, runtime, runtimeBaseline, followUp, followUpLabel: () => presentDirectorLabel(followUp.availableActions[0]),
            production: buildPrimaryAction({ ...context, task: { ...task, checkpointType: "production_experience_required" } }),
            open: buildPrimaryAction({ ...context, task: null }),
            locale: lang => act(() => setLocale(lang)), click: el => act(() => el.click()),
            close: () => act(() => root.unmount()) };
        }` }, bundle: true, format: "esm", platform: "node", packages: "external", jsx: "automatic",
      alias: { "@": path.join(client, "src") }, define: { "import.meta.env": "{}" }, outfile: output,
    });
    const { mount, progressViews } = await import(pathToFileURL(output).href);
    app = await mount();
    const chinese = progressViews();
    assert.equal(chinese.raw, "进展：1/3 个步骤完成，1 个产物记录，1 个步骤待确认，1 个步骤失败，1 个用户内容受保护，1 个产物需确认，1 个修复任务。");
    assert.ok(chinese.cockpit.includes(chinese.raw));
    assert.ok(chinese.chapters.includes(chinese.rawExplanation));
    const doc = dom.window.document;
    const button = text => [...doc.querySelectorAll("button")].find(el => el.textContent.trim() === text);
    const primary = button("重规划后继续");
    const pending = doc.querySelector('button[aria-pressed="true"]');
    assert.ok(primary);
    assert.match(pending.textContent, /待处理/);
    const approvalPoint = [...doc.querySelectorAll("input:checked")].at(-1);
    assert.ok(approvalPoint);
    await app.locale("en");
    const english = progressViews();
    assert.ok(english.cockpit.includes("Progress: steps completed: 1/3, artifact records: 1, steps awaiting confirmation: 1, failed steps: 1, protected user items: 1, items awaiting review: 1, revision tasks: 1."));
    assert.ok(english.empty.includes("Progress: steps completed: 0/0, artifact records: 0."));
    assert.ok(english.phases.includes("chapter writing 0%, quality revision 100%"));
    assert.ok(english.chapters.includes("Chapters ready to continue: 1/3. Planning 0%, quality revision 50%, overall 24%."));
    assert.equal(english.raw, chinese.raw);
    assert.equal(english.rawExplanation, chinese.rawExplanation);
    assert.ok(english.legacy.includes("作者保存的历史进展"));
    assert.ok(english.legacyDetail.includes("保留历史分解"));
    assert.equal(approvalPoint, [...doc.querySelectorAll("input:checked")].at(-1));
    assert.deepEqual(app.approvalChanges, []);
    assert.deepEqual(app.approvalDraft, ["character_setup_ready"]);
    assert.equal(JSON.stringify(app.runtime), app.runtimeBaseline);
    assert.equal(app.followUp.availableActions[0].code, "continue_auto_execution");
    assert.ok(app.followUpLabel().includes("作者选定的章节"));
    assert.match(app.followUpLabel(), /continue/i);
    assert.equal(primary, button("Continue after replanning"));
    assert.equal(doc.querySelector('button[aria-pressed="true"]'), pending);
    assert.match(pending.textContent, /Includes a required replan/);
    for (const phrase of ["Your confirmation is needed", "Review the results or affected chapters", "1 chapter affected",
      "2 items need review", "1 call · 1,234 tokens", "1 min 2 sec", "1 record", "Draft chapter prose",
      "Writing will continue in the meantime", "Record the issue for quality revision and continue writing",
      "Continue after cast approval", "Continue automatically within the safe scope", "作者原稿", "用户历史记录", "供应商原始诊断 #47", "工作进程外部诊断", "Switch models and continue"]) {
      assert.ok(doc.body.textContent.includes(phrase), phrase);
    }
    assert.ok(doc.body.textContent.includes(new Date(app.projection.timeline[0].occurredAt).toLocaleString("en")));
    assert.deepEqual(app.dispatched, []);
    assert.deepEqual(app.sections, []);
    await app.click(primary);
    await app.click(pending);
    assert.equal(app.dispatched[0][0], app.projection);
    assert.equal(app.dispatched[0][1], app.action);
    assert.deepEqual(app.action.commandPayload, { taskId: "director-1", continuationMode: "auto_execute_range" });
    assert.deepEqual(app.sections, ["pending"]);
    assert.equal(JSON.stringify(app.projection), app.baseline);
    assert.equal(app.production.type, app.open.type);
    await app.render(app.production);
    assert.ok(button("Choose how to draft chapters"));
    await app.render(app.open);
    assert.ok(button("Open novel"));
    await app.render(app.legacyAction);
    assert.ok(button("历史专用操作"));
  } finally {
    await app?.close();
    for (const reset of restore.reverse()) reset();
    dom.window.close();
    await rm(output, { force: true });
  }
});
