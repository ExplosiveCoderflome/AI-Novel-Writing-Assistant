import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const clientSrcRoot = join(root, "../..");
const read = (relativePath) => readFileSync(join(root, relativePath), "utf8");

function collectTsxFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectTsxFiles(full, out);
    } else if (entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

// Ratchet list of legacy files outside directorNext/workspace still awaiting raw <select> migration.
// This list may ONLY shrink until it reaches 0; adding any new raw <select> fails CI.
const LEGACY_RAW_SELECT_ALLOWLIST = new Set([
  "components/agentConversation/AssistantSessionBar.tsx",
  "components/chapterEditing/AuthorPreferenceCandidateBanner.tsx",
  "components/characterConversation/CharacterConversationWorkbench.tsx",
  "components/creation/WritingLanguageField.tsx",
  "components/directorNext/characters/DirectorCharacterCandidates.tsx",
  "components/directorVersion/DirectorVersionControl.tsx",
  "components/settings/ChapterReviewRetryFields.tsx",
  "mobile/terminal/MobileNovel.tsx",
  "pages/directorNext/openingAgent/BookOpeningAgentPage.tsx",
  "pages/directorNext/openingAgent/BookOpeningBriefPanel.tsx",
  "pages/directorNext/openingAgent/BookOpeningTrialDialog.tsx",
  "pages/novels/autoDirector/StageModelRun.tsx",
  "pages/novels/autoDirector/candidateReview/CandidateReviewWorkspace.tsx",
  "pages/novels/autoDirector/ideaConstellation/StoryConstellationDialog.tsx",
  "pages/novels/components/directorWorkspace/inspection/DirectorStepCalibrationDialog.tsx",
  "pages/novels/components/directorWorkspace/policy/NovelDirectorIssuePolicyCard.tsx",
  "pages/novels/manuscript/ManuscriptBaselinePanel.tsx",
  "pages/novels/manuscript/ManuscriptImportPage.tsx",
  "pages/novels/manuscript/ManuscriptRevisionPage.tsx",
  "pages/novels/manuscript/ManuscriptStructurePanel.tsx",
  "pages/novelUsage/NovelUsagePage.tsx",
  "pages/outlines/OutlineFeedbackPanel.tsx",
  "pages/outlines/OutlineImportPreview.tsx",
  "pages/outlines/OutlineRevisionPanel.tsx",
  "pages/outlines/OutlineWorkspacePage.tsx",
  "pages/outlines/workspace/OutlineAddNode.tsx",
  "pages/outlines/workspace/OutlineNodeEditor.tsx",
  "pages/promptWorkbench/creationFlow/atlas/AssetReader.tsx",
  "pages/promptWorkbench/creationFlow/atlas/PromptAtlas.tsx",
  "pages/settings/AutoDirectorChannelSettingsCard.tsx",
  "pages/settings/AutoDirectorIssuePolicyCard.tsx",
  "pages/settings/components/ModelCompatibilitySection.tsx",
  "pages/settings/components/ProviderStatusCard.tsx",
]);

test("project surfaces stay borderless and flat by default", () => {
  const card = read("card.tsx");
  assert.match(card, /border-transparent/);
  assert.match(card, /shadow-none/);
  assert.doesNotMatch(card, /rounded-xl border bg-card text-card-foreground shadow-sm/);
});

test("global ui/select solves sizes, empty-value safety, options shorthand, exact width alignment, and stutter-free popover", () => {
  const select = read("select.tsx");
  assert.match(select, /export type SelectSize = "sm" \| "md" \| "lg"/);
  assert.match(select, /EMPTY_SELECT_SENTINEL/);
  assert.match(select, /encodeSelectValue/);
  assert.match(select, /decodeSelectValue/);
  assert.match(select, /hasEmptyOption/);
  assert.match(select, /resolveSelectRootValue/);
  assert.match(select, /selectEmptyValue/);
  assert.match(select, /options\?: readonly SelectOptionItem\[\]/);
  assert.match(select, /z-\[80\]/);
  assert.match(select, /w-\[var\(--radix-select-trigger-width\)\]/);
  assert.match(select, /sideOffset = 4/);
  assert.doesNotMatch(select, /backdrop-blur/);
});

test("directorNext/workspace uses zero raw <select> and client/src forbids adding any new raw <select>", () => {
  const tsxFiles = collectTsxFiles(clientSrcRoot);
  const workspaceViolations = [];
  const unexpectedGlobalViolations = [];

  for (const filePath of tsxFiles) {
    const rel = relative(clientSrcRoot, filePath).replace(/\\/g, "/");
    const content = readFileSync(filePath, "utf8");
    if (!/<select\b/.test(content)) continue;
    if (rel.startsWith("pages/directorNext/workspace/")) {
      workspaceViolations.push(rel);
    } else if (!LEGACY_RAW_SELECT_ALLOWLIST.has(rel)) {
      unexpectedGlobalViolations.push(rel);
    }
  }

  assert.deepEqual(
    workspaceViolations,
    [],
    `directorNext/workspace must use global @/components/ui/select (0 raw <select>), found: ${workspaceViolations.join(", ")}`,
  );
  assert.deepEqual(
    unexpectedGlobalViolations,
    [],
    `New raw <select> elements are forbidden outside legacy allowlist; use @/components/ui/select instead: ${unexpectedGlobalViolations.join(", ")}`,
  );
});

test("directorNext/workspace center-pane views share WorkspaceSurface as single width source of truth", () => {
  const surface = read("../../pages/directorNext/workspace/WorkspaceSurface.tsx");
  assert.match(surface, /WORKSPACE_FLUID_SURFACE_CLASS/);
  assert.match(surface, /WORKSPACE_READING_SURFACE_CLASS/);
  assert.match(surface, /data-workspace-surface/);

  const fluidViews = [
    "../../pages/directorNext/workspace/AssetDetail.tsx",
    "../../pages/directorNext/workspace/PlanningDetail.tsx",
    "../../pages/directorNext/workspace/visualizations/productionFlow/ProductionFlowView.tsx",
    "../../pages/directorNext/workspace/studio/ReaderAndRevisionStudioView.tsx",
    "../../pages/directorNext/workspace/ledgers/LedgerView.tsx",
    "../../pages/directorNext/workspace/characters/CastTimeline.tsx",
    "../../pages/directorNext/workspace/visualizations/WorldMapView.tsx",
    "../../pages/directorNext/workspace/visualizations/CharacterGraphView.tsx",
  ];
  for (const viewPath of fluidViews) {
    const src = read(viewPath);
    assert.match(src, /WorkspaceSurface/, `${viewPath} must render inside WorkspaceSurface`);
    assert.match(src, /mode="fluid"/, `${viewPath} must use mode="fluid" to fill the resizable center pane`);
    assert.doesNotMatch(
      src,
      /<WorkspaceSurface[^>]*mx-auto[^>]*max-w-/,
      `${viewPath} must not override fluid width with centered max-w-*`,
    );
  }

  const readingViews = [
    "../../pages/directorNext/workspace/ChapterReader.tsx",
    "../../pages/directorNext/workspace/ReviewDetail.tsx",
  ];
  for (const viewPath of readingViews) {
    const src = read(viewPath);
    assert.match(src, /WorkspaceSurface/, `${viewPath} must render inside WorkspaceSurface`);
    assert.match(src, /"reading"/, `${viewPath} must use WorkspaceSurface reading mode for prose`);
  }
});

test("active design guidance keeps UI primitives project owned and codifies Select + WorkspaceSurface", () => {
  const design = read("../../../../docs/design/product-ui-design-system.md");
  const agents = read("../../../../AGENTS.md");
  assert.match(design, /Low-border Hierarchy/);
  assert.match(design, /禁止安装新的 shadcn\/ui 组件或运行其生成器/);
  assert.match(design, /普通 Surface\/Card 默认无可见边框和阴影/);
  assert.match(design, /WorkspaceSurface/);
  assert.match(design, /禁止新增裸写原生 `<select>`/);
  assert.match(design, /横向功能区的宽度调整（必须）/);
  assert.match(agents, /## 界面与文案/);
  assert.match(agents, /docs\/design\/product-ui-design-system\.md/);
  assert.match(agents, /可左右拖动的宽度分隔线/);
  assert.match(agents, /普通内容靠排版、间距、对齐、浅底色和分隔线分组。边框仅用于/);
  assert.match(agents, /阴影仅用于浮层和临时抬升/);
  assert.match(agents, /禁止安装或生成新的 shadcn\/ui 组件/);
});

test("horizontal desktop panes in NovelWorkspace and ReaderCurveSection use ResizableWorkspace instead of fixed columns", () => {
  const workspace = read("../../pages/directorNext/workspace/NovelWorkspace.tsx");
  const readerCurve = read("../../pages/directorNext/workspace/studio/ReaderCurveSection.tsx");

  assert.match(workspace, /id="director-resource-layout"/);
  assert.match(workspace, /id="director-chapter-inspector-layout"/);
  assert.doesNotMatch(
    workspace,
    /\[@container_\(min-width:52rem\)\]:w-\[22rem\]/,
    "Docked ChapterInspectorRail must use ResizableWorkspace rather than a hardcoded fixed width",
  );
  assert.match(readerCurve, /ResizableWorkspace/);
  assert.match(readerCurve, /id="director-reader-notes-layout"/);
  assert.doesNotMatch(
    readerCurve,
    /grid-cols-\[15rem_minmax\(0,1fr\)\]/,
    "Multi-chapter reader notes must use ResizableWorkspace rather than a fixed-width grid",
  );

  const companionSecondDraft = read("../../pages/directorNext/workspace/ChapterSecondDraftCompanionTab.tsx");
  assert.doesNotMatch(
    companionSecondDraft,
    /generateNovelSecondDraftPlan|applyNovelSecondDraftProposals|updateNovelSecondDraftSession|generateSafeWholeChapterRewrite/,
    "ChapterSecondDraftCompanionTab must remain a read-only handoff view and must not duplicate SecondDraftSection session mutations",
  );
});
