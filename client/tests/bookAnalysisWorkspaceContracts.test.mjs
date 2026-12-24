import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const clientRoot = resolve(import.meta.dirname, "..");
const bookAnalysisRoot = resolve(clientRoot, "src/pages/bookAnalysis");
const read = (relativePath) => readFileSync(resolve(clientRoot, relativePath), "utf8");

function listSourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return listSourceFiles(path);
    }
    return [".ts", ".tsx"].includes(extname(entry.name)) ? [path] : [];
  });
}

test("book analysis reserves the large header and guidance for states that need them", () => {
  const page = read("src/pages/bookAnalysis/BookAnalysisPage.tsx");
  const toolbar = read("src/pages/bookAnalysis/components/BookAnalysisWorkspaceToolbar.tsx");

  assert.match(page, /!workspace\.selectedAnalysisId \? \(/);
  assert.match(page, /<WorkspaceHeader/);
  assert.match(page, /<WorkspaceNextAction/);
  assert.match(page, /nextAction\.tone !== "success"/);
  assert.match(page, /<WorkspaceStateNotice/);
  assert.match(toolbar, /<OpenInCreativeHubButton/);
  assert.match(toolbar, /bookAnalysisId: selectedAnalysis\.id/);
});

test("book analysis keeps status budget and publishing actions in the compact result toolbar", () => {
  const toolbar = read("src/pages/bookAnalysis/components/BookAnalysisWorkspaceToolbar.tsx");
  assert.match(toolbar, /formatStatus\(selectedAnalysis\.status\)/);
  assert.match(toolbar, /messageKey="toolbarBudgetUsageSummary"/);
  assert.match(toolbar, /onPublish/);
  assert.match(toolbar, /onDownload/);
  assert.match(toolbar, /onCreateStyleProfile/);
});

test("book analysis provides loading error and retry states for list and detail queries", () => {
  const page = read("src/pages/bookAnalysis/BookAnalysisPage.tsx");
  const sidebar = read("src/pages/bookAnalysis/components/BookAnalysisSidebar.tsx");
  assert.match(page, /analysesLoading/);
  assert.match(page, /analysesError/);
  assert.match(page, /retryAnalyses/);
  assert.match(page, /detailLoading/);
  assert.match(page, /detailError/);
  assert.match(page, /retryDetail/);
  assert.match(sidebar, /loading/);
  assert.match(sidebar, /errorMessage/);
  assert.match(sidebar, /onRetry/);
});

test("source and chapter failures only degrade comparison and expose a retry", () => {
  const page = read("src/pages/bookAnalysis/BookAnalysisPage.tsx");
  const detail = read("src/pages/bookAnalysis/components/BookAnalysisDetailPanel.tsx");
  assert.match(page, /sourceLoading/);
  assert.match(page, /sourceError/);
  assert.match(page, /chaptersLoading/);
  assert.match(page, /chaptersError/);
  assert.match(detail, /"loadingSourceReadingPosition"/);
  assert.match(detail, /messageKey="generatedResultsPreserved"/);
  assert.match(detail, /onRetrySource/);
  assert.match(detail, /onRetryChapters/);
  assert.match(detail, /enabled=\{isDualPane && !sourceError && !chaptersError\}/);
  assert.match(detail, /<BookAnalysisSectionCard/);
});

test("book analysis puts current results before the history list below extra-wide screens", () => {
  const page = read("src/pages/bookAnalysis/BookAnalysisPage.tsx");
  assert.match(page, /className="order-2 min-w-0 xl:order-1[^\"]*"/);
  assert.match(page, /className="order-1 min-w-0 space-y-\d+ xl:order-2"/);
  assert.match(page, /id="book-analysis-results"/);
});

test("book analysis selection uses URL as the single source before local query state sync", () => {
  const workspaceHook = read("src/pages/bookAnalysis/hooks/useBookAnalysisWorkspace.ts");
  const blockStart = workspaceHook.indexOf("const openAnalysis =");
  const blockEnd = workspaceHook.indexOf("const createMutation", blockStart);
  const openAnalysisBlock = workspaceHook.slice(blockStart, blockEnd);

  assert.ok(blockStart >= 0 && blockEnd > blockStart);
  assert.match(openAnalysisBlock, /setSearchParams/);
  assert.match(openAnalysisBlock, /next\.set\("analysisId", analysisId\)/);
  assert.match(openAnalysisBlock, /next\.set\("documentId", documentId\)/);
  assert.doesNotMatch(openAnalysisBlock, /setSelectedAnalysisId/);
  assert.doesNotMatch(openAnalysisBlock, /setSelectedDocumentId/);
});

test("book analysis history rows are route links instead of event-only buttons", () => {
  const page = read("src/pages/bookAnalysis/BookAnalysisPage.tsx");
  const sidebar = read("src/pages/bookAnalysis/components/BookAnalysisSidebar.tsx");

  assert.match(sidebar, /import \{ Link \} from "react-router-dom"/);
  assert.match(sidebar, /<Link/);
  assert.match(sidebar, /pathname: "\/book-analysis"/);
  assert.match(sidebar, /analysisId: item\.id/);
  assert.match(sidebar, /documentId: item\.documentId/);
  assert.match(sidebar, /className=\{`relative block w-full/);
  assert.doesNotMatch(page, /workspace\.openAnalysis\(analysisId, documentId\)/);
});

test("book analysis character profiles prioritize reading over maintenance controls", () => {
  const panel = read("src/pages/bookAnalysis/components/BookAnalysisCharacterPanel.tsx");
  const candidate = read("src/pages/bookAnalysis/components/BookAnalysisCharacterCandidateCard.tsx");

  assert.match(panel, /<details className="group overflow-hidden rounded-2xl/);
  assert.match(panel, /"generateAndAddCharacters"/);
  assert.match(panel, /aria-pressed=\{selectedDimensions\.includes\(dimension\)\}/);
  assert.match(panel, /<article/);
  assert.match(panel, /"growthArc"/);
  assert.match(panel, /"keyScenes"/);
  assert.match(panel, /"appearanceAndVisuals"/);
  assert.match(candidate, /rounded-xl bg-background\/75/);
  assert.doesNotMatch(panel, /rounded-md bg-muted\/30 p-2/);
});

test("book analysis character appearance reads as a visual timeline", () => {
  const appearance = read("src/pages/bookAnalysis/components/BookAnalysisCharacterAppearancePanel.tsx");
  const images = read("src/pages/bookAnalysis/components/BookAnalysisCharacterImagePanel.tsx");

  assert.match(appearance, /"currentAppearance"/);
  assert.match(appearance, /aspect-\[4\/3\]/);
  assert.match(appearance, /aria-pressed=\{targetPercent === value\}/);
  assert.match(appearance, /"chapterAppearanceRecords"/);
  assert.match(appearance, /border-l border-primary\/20/);
  assert.doesNotMatch(appearance, /type="range"/);
  assert.match(images, /border-t border-border\/35/);
  assert.match(images, /rounded-xl bg-muted\/20/);
});

test("book analysis stays on semantic tokens without decorative gradients", () => {
  const sources = listSourceFiles(bookAnalysisRoot).map((path) => readFileSync(path, "utf8")).join("\n");
  assert.doesNotMatch(sources, /#[0-9a-f]{3,8}/i);
  assert.doesNotMatch(sources, /(?:slate|amber|yellow|emerald|sky|rose|red|green|blue)-\d/);
  assert.doesNotMatch(sources, /bg-gradient/);
});

test("book analysis compares generated and edited text before adoption through the save action", () => {
  const card = read("src/pages/bookAnalysis/components/BookAnalysisSectionCard.tsx");
  assert.match(card, /"compareAiVersion"/);
  assert.match(card, /"newGenerationResult"/);
  assert.match(card, /onClick=\{\(\) => onDraftChange\(section, \{ editedContent: aiContent \}\)\}/);
  assert.match(card, /"fillDraftSaveToApply"/);
  assert.match(card, /onClick=\{\(\) => onSave\(section\)\}/);
});

test("book analysis sidebar hidden action overlay disables pointer events until hover or focus", () => {
  const sidebar = read("src/pages/bookAnalysis/components/BookAnalysisSidebar.tsx");
  assert.match(sidebar, /pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100/);
});

test("book analysis exposes manual recovery resume entry and blocks section regeneration while busy", () => {
  const page = read("src/pages/bookAnalysis/BookAnalysisPage.tsx");
  const toolbar = read("src/pages/bookAnalysis/components/BookAnalysisWorkspaceToolbar.tsx");
  const detail = read("src/pages/bookAnalysis/components/BookAnalysisDetailPanel.tsx");
  const card = read("src/pages/bookAnalysis/components/BookAnalysisSectionCard.tsx");

  assert.match(page, /nextAction\.action === "resume_recovery"/);
  assert.match(page, /workspace\.resumePendingAnalysis/);
  assert.match(toolbar, /manualRecoveryAvailable/);
  assert.match(toolbar, /resumePausedAnalysis/);
  assert.match(detail, /isAnalysisBusy=\{selectedAnalysis\.status === "queued" \|\| selectedAnalysis\.status === "running"\}/);
  assert.match(card, /!isAnalysisBusy/);
});
