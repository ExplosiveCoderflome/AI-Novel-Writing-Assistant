import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { getNovelWorkspaceHref } from "../src/lib/novelRoutes.ts";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const progressPanel = read("../src/pages/novels/components/directorWorkspace/progress/ProgressPanel.tsx");
const shelfPage = read("../src/pages/novels/simpleCreation/SimpleNovelShelfPage.tsx");
const journey = read("../src/pages/novels/components/directorWorkspace/preparation/NovelDirectorPreparationJourney.tsx");
const journeyMessages = read("../src/i18n/locales/zh-CN/features/novelDirectorPreparationJourney/messages.ts");
const createPage = read("../src/pages/novels/autoDirector/AutoDirectorCreatePage.tsx");
const candidateStage = read("../src/pages/novels/autoDirector/StageCandidates.tsx");
const basicSetupStage = read("../src/pages/novels/autoDirector/StageBasicSetup.tsx");
const basicInfo = read("../src/pages/novels/novelBasicInfo.shared.ts");
const basicInfoForm = read("../src/pages/novels/basicInfo/domain/form.ts");
const basicInfoCatalog = read("../src/pages/novels/basicInfo/presentation/catalog.ts");
const directorRequest = read("../src/pages/novels/components/NovelAutoDirectorDialog.shared.ts");
const experienceHandoff = read("../src/pages/novels/components/directorWorkspace/handoff/NovelProductionExperienceHandoff.tsx");

test("workspace routing follows the persisted novel experience without a redirect bounce", () => {
  assert.equal(getNovelWorkspaceHref({
    id: "book",
    creationExperience: "professional",
    latestAutoDirectorTask: { productionExperience: "simple" },
  }), "/novels/book/edit");
  assert.equal(getNovelWorkspaceHref({
    id: "book",
    creationExperience: "simple",
    latestAutoDirectorTask: { productionExperience: "professional" },
  }), "/novels/book/simple");
});

test("director pages use the global live view and omit passive task-center actions", () => {
  assert.doesNotMatch(progressPanel, /LiveExecutionDialog/);
  assert.doesNotMatch(shelfPage, /LiveExecutionDialog/);
  assert.doesNotMatch(progressPanel, /稍后回来查看|查看执行详情|查看运行详情/);
});

test("preparation journey only reports viewable resources instead of decorative mode choices", () => {
  assert.match(journeyMessages, /已完成的成果可以直接查看/);
  assert.match(journey, /completed: uiTextValue\(\(chapterProgress\.completed\)/);
  assert.match(journey, /total: uiTextValue\(\(chapterProgress\.total\)/);
  assert.match(journeyMessages, /正文已生成/);
  assert.match(progressPanel, /director-preparation-\$\{onboardingNovelId\}/);
  assert.doesNotMatch(journey, /正文尚未开始生成|简易创作 · AI 写完整本书|专业创作 · 进入完整工作台/);
});

test("created projects offer both switchable creation modes", () => {
  assert.match(createPage, /"simpleMode"/);
  assert.match(createPage, /"professionalMode"/);
  assert.match(createPage, /setNovelCreationExperience\(createdNovelId, "simple"\)/);
  assert.match(createPage, /setNovelCreationExperience\(createdNovelId, "professional"\)/);
  assert.doesNotMatch(createPage, /selectNovelProductionExperience/);
});

test("a failed director task cannot be shown as a running dashboard", () => {
  assert.match(progressPanel, /const taskHasTerminalFailure = task\?\.status === "failed" \|\| task\?\.status === "cancelled"/);
  assert.match(progressPanel, /const dashboardViewForDisplay = taskHasTerminalFailure \? null : dashboardView/);
  assert.match(progressPanel, /const displayStateForDisplay = taskHasTerminalFailure \? null : displayState/);
  assert.match(progressPanel, /task\?\.checkpointSummary\?\.trim\(\)/);
});

test("candidate generation failures expose a quick retry on the current page", () => {
  assert.match(candidateStage, /quickRetryLabel=\{uiI18n\.t\("presentation\.quickRetry"/);
  assert.match(candidateStage, /controller\.continueMutation\.mutate\(\)/);
  assert.match(progressPanel, /visualMode === "execution_failed" \|\| task\?\.pendingManualRecovery/);
  assert.match(progressPanel, /isConfirmingAndContinuing \? uiI18n\.t\("presentation\.retrying"/);
});

test("candidate recovery and task changes keep the experience choice on the page until selection succeeds", () => {
  assert.equal((createPage.match(/getCandidateTaskNovelHref\(/g) ?? []).length, 2);
  assert.match(createPage, /const novelHref = getCandidateTaskNovelHref\(task\);[\s\S]*?if \(novelHref\) \{\s*navigate\(novelHref, \{ replace: true \}\);/);
  assert.match(createPage, /const novelHref = getCandidateTaskNovelHref\(controller\.directorTask \?\? restoredWorkflowTask\);[\s\S]*?if \(novelHref\) \{\s*navigate\(novelHref, \{ replace: true \}\);/);
  assert.match(candidateStage, /const directorTask = controller\.directorTask;[\s\S]*?isProductionExperienceChoicePending\(directorTask\)/);
  assert.match(experienceHandoff, /onSuccess: async \(response\) =>/);
  assert.match(experienceHandoff, /navigate\(getTaskSourceHref\(response\.targetRoute\), \{ replace: true \}\)/);
});

test("director basic setup offers an AI-recommended optional power system", () => {
  assert.match(basicSetupStage, /"powerSystem"/);
  assert.match(basicSetupStage, /POWER_SYSTEM_OPTIONS/);
  assert.match(basicInfo, /export \* from "\.\/basicInfo\/index\.ts"/);
  assert.match(basicInfoForm, /powerSystemPreference: "ai_recommend"/);
  assert.match(basicInfoCatalog, /value: "none"/);
  assert.match(basicInfoCatalog, /value: "soft"/);
  assert.match(basicInfoCatalog, /value: "ranked"/);
  assert.match(basicInfoCatalog, /"presentation\.letAiDecideWhetherAPowerSystemIsNeeded"/);
  assert.match(directorRequest, /powerSystemPreference: basicForm\.powerSystemPreference/);
});

test("demo sandbox hides blocked settings recovery actions and offers retry plus demo model settings", () => {
  assert.match(progressPanel, /const showBudgetRecovery = !demoSession\s*&& visualMode === "execution_failed"\s*&& candidateSetupFlow\s*&& isBudgetExhaustedFailure/);
  assert.match(progressPanel, /budgetRecovery\.recover\("disable_thinking"\)/);
  assert.match(progressPanel, /disableDeepThinkingAndRetry/);
  assert.match(progressPanel, /budgetRecovery\.recover\("raise_budget"\)/);
  assert.match(progressPanel, /increaseTheOutputLimitAndRetry/);
  assert.match(progressPanel, /const showDemoBudgetRecovery = Boolean\(demoSession\)\s*&& visualMode === "execution_failed"\s*&& candidateSetupFlow\s*&& isBudgetExhaustedFailure/);
  assert.match(progressPanel, /\{showDemoBudgetRecovery \? \([\s\S]*?onClick=\{onConfirmAndContinue\}[\s\S]*?retryFromCheckpoint[\s\S]*?onClick=\{demoModel\.openSettings\}[\s\S]*?connectOrTrialModel[\s\S]*?\) : null\}/);
});
