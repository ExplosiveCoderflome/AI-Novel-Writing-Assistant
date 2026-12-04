import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const clientRoot = resolve(import.meta.dirname, "..");
const read = (relativePath) => readFileSync(resolve(clientRoot, relativePath), "utf8");

test("workspace facade exposes the shared workbench contract", () => {
  const facade = read("src/components/workspace/index.ts");
  assert.match(facade, /WorkspaceHeader/);
  assert.match(facade, /WorkspaceNextAction/);
  assert.match(facade, /WorkspaceStateNotice/);
  assert.match(facade, /WorkspaceTone/);
});

test("task queue facade exposes severity impact empty and summary contracts", () => {
  const facade = read("src/components/taskQueue/index.ts");
  assert.match(facade, /TaskQueueSeverityBadge/);
  assert.match(facade, /TaskQueueImpactNotice/);
  assert.match(facade, /TaskQueueEmptyState/);
  assert.match(facade, /TaskQueueSummaryGrid/);
});

test("shared workspace and task queue components stay token based", () => {
  const sources = [
    "src/components/workspace/WorkspaceHeader.tsx",
    "src/components/workspace/WorkspaceNextAction.tsx",
    "src/components/workspace/WorkspaceStateNotice.tsx",
    "src/components/taskQueue/TaskQueuePrimitives.tsx",
    "src/components/taskQueue/TaskQueueSemantic.tsx",
  ].map(read).join("\n");
  assert.doesNotMatch(sources, /#[0-9a-f]{3,8}/i);
  assert.doesNotMatch(sources, /(?:slate|amber|yellow|emerald|sky|rose|red|green|blue)-\d/);
  assert.doesNotMatch(sources, /bg-gradient/);
});

test("task and follow-up pages expose recovery states and resolve book entry by novel identity", () => {
  const taskPage = read("src/pages/tasks/TaskCenterPage.tsx");
  const taskFilters = read("src/pages/tasks/components/TaskCenterFilterPanel.tsx");
  const followUpPage = read("src/pages/autoDirectorFollowUps/AutoDirectorFollowUpCenterPage.tsx");
  const followUpList = read("src/pages/autoDirectorFollowUps/components/AutoDirectorFollowUpList.tsx");
  const followUpOverview = read("src/pages/autoDirectorFollowUps/components/AutoDirectorFollowUpOverview.tsx");
  assert.match(taskPage, /WorkspaceHeader/);
  assert.match(taskPage, /WorkspaceNextAction/);
  assert.match(taskPage, /TaskCenterDetailPanel/);
  assert.match(taskPage, /getTaskOverview/);
  assert.match(taskPage, /recoveryCandidateCount/);
  assert.match(taskPage, /listRecoveryCandidates/);
  assert.match(followUpPage, /WorkspaceHeader/);
  assert.match(followUpPage, /WorkspaceNextAction/);
  assert.match(followUpPage, /getCurrentDirectorTask\(selectedNovelId\)/);
  assert.match(followUpPage, /stripLegacyTaskUrlParams\(searchParams\)/);
  assert.doesNotMatch(followUpPage, /workspaceTaskId/);
  assert.match(taskFilters, /aria-label=\{uiI18n\.t\("filterByTaskType"/);
  assert.match(followUpList, /aria-label=\{uiI18n\.t\("filterByFollowUpReason"/);
  assert.match(followUpOverview, /aria-pressed=/);
});

test("task center reads as an inbox before exposing runtime diagnostics", () => {
  const taskPage = read("src/pages/tasks/TaskCenterPage.tsx");
  const summary = read("src/pages/tasks/components/TaskCenterSummaryCards.tsx");
  const filters = read("src/pages/tasks/components/TaskCenterFilterPanel.tsx");
  const list = read("src/pages/tasks/components/TaskCenterListPanel.tsx");
  const detail = read("src/pages/tasks/components/TaskCenterDetailSummary.tsx");
  const detailPanel = read("src/pages/tasks/components/TaskCenterDetailPanel.tsx");

  assert.match(taskPage, /xl:grid-cols-\[minmax\(0,1\.25fr\)_minmax\(380px,0\.75fr\)\]/);
  assert.match(summary, /flex flex-wrap items-center/);
  assert.match(filters, /aria-label=\{uiI18n\.t\("filterRunRecords"/);
  assert.match(filters, /sr-only/);
  assert.match(list, /transition-\[width\]/);
  assert.match(list, /messageKey="updated"/);
  assert.doesNotMatch(list, /最近心跳：/);
  assert.match(detail, /<details className="group border-t/);
  assert.match(detail, /uiI18n\.t\("runtimeInformation"/);
  assert.match(detailPanel, /messageKey="presentation\.executionStepCount"/);
});

test("task center stays read only and sends workflow actions back to the source page", () => {
  const taskPage = read("src/pages/tasks/TaskCenterPage.tsx");
  const detailPanel = read("src/pages/tasks/components/TaskCenterDetailPanel.tsx");

  assert.doesNotMatch(taskPage, /useMutation|retryTask|continueNovelWorkflow|cancelTask|archiveTask/);
  assert.doesNotMatch(detailPanel, /可执行动作|noticeAction|failureAction|TaskCenterActionSpec/);
  assert.match(detailPanel, /<Link to=\{getTaskHistorySourceHref\(task\)\}/);
  assert.match(detailPanel, /consequence=\{uiI18n\.t\("presentation\.opensTheTaskSSourcePageWithoutChangingIts"/);
});
