import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const clientRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readClientFile = (relativePath) => readFileSync(join(clientRoot, relativePath), "utf8");

const css = readClientFile("src/index.css");
const tailwindConfig = readClientFile("tailwind.config.ts");
const assetLibraryHeader = readClientFile("src/components/assetLibrary/AssetLibraryHeader.tsx");
const assetLibraryStatus = readClientFile("src/components/assetLibrary/AssetLibraryStatusGrid.tsx");
const assetLibrarySection = readClientFile("src/components/assetLibrary/AssetLibrarySection.tsx");
const knowledgePage = readClientFile("src/pages/knowledge/KnowledgePage.tsx");
const knowledgeDocuments = readClientFile("src/pages/knowledge/components/KnowledgeDocumentsTab.tsx");
const knowledgeOverview = readClientFile("src/pages/knowledge/components/KnowledgeLibraryOverview.tsx");
const knowledgeOps = readClientFile("src/pages/knowledge/components/KnowledgeOpsTab.tsx");
const knowledgeSettings = readClientFile("src/pages/knowledge/components/KnowledgeEmbeddingSettingsCard.tsx");
const worldList = readClientFile("src/pages/worlds/WorldList.tsx");
const worldWorkspace = readClientFile("src/pages/worlds/WorldWorkspace.tsx");
const worldHandbook = readClientFile("src/pages/worlds/components/workspace/WorldHandbookEditor.tsx");
const worldOverview = readClientFile("src/pages/worlds/components/workspace/WorldOverviewTab.tsx");
const worldLayers = readClientFile("src/pages/worlds/components/workspace/WorldLayersTab.tsx");
const worldDeepening = readClientFile("src/pages/worlds/components/workspace/WorldDeepeningTab.tsx");
const worldConsistency = readClientFile("src/pages/worlds/components/workspace/WorldConsistencyTab.tsx");
const worldAssets = readClientFile("src/pages/worlds/components/workspace/WorldAssetsTab.tsx");
const worldVisualization = readClientFile("src/pages/worlds/components/WorldVisualizationBoard.tsx");
const worldGraphCanvas = readClientFile("src/pages/worlds/components/visualization/WorldGraphCanvas.tsx");
const worldGraphElements = readClientFile("src/pages/worlds/components/visualization/WorldGraphElements.tsx");
const worldGraphLayout = readClientFile("src/pages/worlds/components/visualization/worldGraphLayout.ts");
const worldTimeline = readClientFile("src/pages/worlds/components/visualization/WorldTimelinePanel.tsx");
const genrePage = readClientFile("src/pages/genres/GenreManagementPage.tsx");
const genreTreeBrowser = readClientFile("src/pages/genres/components/GenreTreeBrowser.tsx");
const storyModePage = readClientFile("src/pages/storyModes/StoryModeManagementPage.tsx");
const storyModeCreateDialog = readClientFile("src/pages/storyModes/components/StoryModeCreateDialog.tsx");
const storyModeExpansionDialog = readClientFile("src/pages/storyModes/components/StoryModeExpansionDialog.tsx");
const storyModeProfileFields = readClientFile("src/pages/storyModes/components/StoryModeProfileFields.tsx");
const storyModeTreeBrowser = readClientFile("src/pages/storyModes/components/StoryModeTreeBrowser.tsx");
const storyModeProfileDetails = readClientFile("src/components/storyModes/StoryModeProfileDetails.tsx");
const assetTreeNavigator = readClientFile("src/components/assetLibrary/AssetTreeNavigator.tsx");
const characterPage = readClientFile("src/pages/characters/CharacterLibrary.tsx");
const characterCard = readClientFile("src/pages/characters/components/CharacterCard.tsx");
const writingFormulaLanding = readClientFile("src/pages/writingFormula/components/WritingFormulaLanding.tsx");
const writingFormulaWorkbench = readClientFile("src/pages/writingFormula/components/WritingFormulaWorkbenchPanel.tsx");
const writingFormulaCreateDialog = readClientFile("src/pages/writingFormula/components/WritingFormulaCreateDialog.tsx");

test("asset library semantic status colors are registered as theme tokens", () => {
  for (const token of ["success", "warning", "info"]) {
    assert.match(css, new RegExp(`--${token}:`));
    assert.match(tailwindConfig, new RegExp(`${token}:\\s*\\{`));
  }
});

test("asset library shared shells stay restrained and token based", () => {
  const sharedSource = [assetLibraryHeader, assetLibraryStatus, assetLibrarySection].join("\n");
  assert.match(sharedSource, /AssetLibraryHeader/);
  assert.match(sharedSource, /AssetLibraryRecommendation/);
  assert.match(sharedSource, /AssetLibraryEmptyState/);
  assert.match(sharedSource, /text-warning/);
  assert.match(sharedSource, /text-success/);
  assert.match(sharedSource, /text-info/);
  assert.doesNotMatch(sharedSource, /#[0-9a-f]{3,8}/i);
  assert.doesNotMatch(sharedSource, /(?:slate|amber|emerald|sky|rose|red|blue|green)-\d/);
  assert.doesNotMatch(sharedSource, /gradient|rounded-(?:xl|2xl|3xl)|shadow-(?:sm|md|lg|xl|2xl)/);
});

test("phase one asset pages expose purpose status recommendation and recovery states", () => {
  for (const source of [knowledgeOverview, genrePage, characterPage]) {
    assert.match(source, /AssetLibraryHeader/);
    assert.match(source, /AssetLibrary(?:StatusGrid|Recommendation)/);
  }

  assert.match(knowledgePage, /KnowledgeLibraryOverview/);
  assert.match(knowledgeDocuments, /isLoading/);
  assert.match(knowledgeDocuments, /errorMessage/);
  assert.match(knowledgeDocuments, /onRetry/);
  assert.match(knowledgeDocuments, /AssetLibraryEmptyState/);
  assert.match(genrePage, /genreTreeQuery\.isLoading/);
  assert.match(genrePage, /genreTreeQuery\.isError/);
  assert.match(characterPage, /characterListQuery\.isLoading/);
  assert.match(characterPage, /characterListQuery\.isError/);
  assert.match(characterPage, /useDemoSession/);
  assert.match(characterPage, /imagesEnabled={!demo}/);
  assert.match(characterCard, /imagesEnabled/);
});

test("knowledge library presents a document shelf before maintenance controls", () => {
  assert.match(knowledgeOverview, /aria-label=\{uiI18n\.t\("knowledgeMaterialStatus"/);
  assert.match(knowledgeOverview, /recommendation\.tone !== "success"/);
  assert.match(knowledgePage, /TabsTrigger value="documents" className="rounded-full/);
  assert.match(knowledgeDocuments, /"documentShelf"/);
  assert.match(knowledgeDocuments, /xl:grid-cols-2/);
  assert.match(knowledgeDocuments, /"moreActions"/);
  assert.match(knowledgeDocuments, /label=\{uiI18n\.t\("continueWriting"/);
  assert.match(knowledgeDocuments, /onOpenRecallTest/);
  assert.match(knowledgeDocuments, /onReindexDocument/);
  assert.match(knowledgeDocuments, /confirmArchiveDocument/);
});

test("knowledge maintenance keeps recovery obvious and technical detail secondary", () => {
  assert.match(knowledgeOps, /"materialRetrievalAvailability"/);
  assert.match(knowledgeOps, /"checkRetrievalSettings"/);
  assert.match(knowledgeOps, /"syncHistoryTitle"/);
  assert.match(knowledgeOps, /"jobDetails"/);
  assert.doesNotMatch(knowledgeOps, /最近失败任务/);
  assert.match(knowledgeSettings, /"letDocumentsJoinWriting"/);
  assert.match(knowledgeSettings, /"chooseDocumentUnderstanding"/);
  assert.match(knowledgeSettings, /"connectDocumentLibrary"/);
  assert.match(knowledgeSettings, /"advancedSettings"/);
  assert.match(knowledgeSettings, /"saveRetrievalSettings"/);
});

test("world library presents reusable story samples before handbook detail", () => {
  assert.match(worldList, /"useASampleInANovel"/);
  assert.match(worldList, /"expandStoryClues"/);
  assert.match(worldList, /2xl:grid-cols-3/);
  assert.match(worldList, /"viewWorldHandbook"/);
  assert.match(worldList, /"organizeSample"/);
  assert.match(worldList, /handleDelete/);
  assert.match(worldList, /worldListQuery\.isLoading/);
  assert.match(worldList, /worldListQuery\.isError/);
  assert.doesNotMatch(worldList, /grid grid-cols-4 gap-2 text-center/);
});

test("world workspace keeps handbook reading primary and AI maintenance guided", () => {
  assert.match(worldWorkspace, /"backToWorldSampleLibrary"/);
  assert.match(worldWorkspace, /<ActiveRouteModelPill taskType="planner"/);
  assert.doesNotMatch(worldWorkspace, /provider: llm\.provider|model: llm\.model/);
  assert.match(worldWorkspace, /TabsTrigger value="structure" className="rounded-full/);
  assert.match(worldHandbook, /"startWithTheWorldSImpressionAndCentralConflict"/);
  assert.match(worldOverview, /"readWorldAndGraphs"/);
  assert.match(worldOverview, /messageKey="presentation.coreRuleCount"/);
  assert.match(worldLayers, /"aiLayerSummaries"/);
  assert.match(worldLayers, /"refineCurrentContentWithAi"/);
  assert.match(worldDeepening, /"fillKeyWorldDetails"/);
  assert.match(worldConsistency, /"checkWorldConsistency"/);
  assert.match(worldAssets, /rounded-full px-4 py-2/);
  assert.match(worldAssets, /"mapsAndGraphs"/);
  assert.match(worldAssets, /"versionSnapshots"/);
  assert.match(worldAssets, /"exportBackup"/);
  assert.match(worldAssets, /"importTextLabel"/);
});

test("world visualizations separate layout, canvas, and view controls", () => {
  assert.match(worldVisualization, /WorldGraphCanvas/);
  assert.match(worldVisualization, /"organizationGraphNodesRelationships"/);
  assert.match(worldVisualization, /"worldMapLocationsRoutes"/);
  assert.match(worldVisualization, /WorldTimelinePanel/);
  assert.match(worldGraphCanvas, /ReactFlow/);
  assert.match(worldGraphCanvas, /WorldGraphNode/);
  assert.match(worldGraphCanvas, /WorldGraphEdge/);
  assert.match(worldGraphCanvas, /getVisibleEdgeLabelIds/);
  assert.match(worldGraphCanvas, /edgeHoverTimerRef/);
  assert.match(worldGraphCanvas, /window\.setTimeout/);
  assert.match(worldGraphCanvas, /"dragLocationsToArrangeTheMapHoverOverRoutes"/);
  assert.match(worldGraphCanvas, /"dragOrganizationsToArrangeTheGraphHoverOverA"/);
  assert.match(worldGraphCanvas, /FullscreenView/);
  assert.match(worldGraphCanvas, /"presentation.viewGraphFullscreen"/);
  assert.match(worldGraphCanvas, /"presentation.exitGraphFullscreen"/);
  assert.match(worldGraphElements, /EdgeLabelRenderer/);
  assert.match(worldGraphElements, /interactionWidth=\{28\}/);
  assert.match(worldGraphElements, /line-clamp-2/);
  assert.match(worldGraphElements, /group-focus-within:block/);
  assert.match(worldGraphElements, /"clickAnEmptyAreaOfTheCanvasToClose"/);
  assert.match(worldGraphLayout, /forceSimulation/);
  assert.match(worldGraphLayout, /forceLink/);
  assert.match(worldGraphLayout, /forceX/);
  assert.match(worldGraphLayout, /spreadAxis/);
  assert.match(worldGraphLayout, /seededRandom/);
  assert.match(worldGraphLayout, /getVisibleEdgeLabelIds/);
  assert.match(worldTimeline, /"worldTimelineScrollHorizontally"/);
  assert.match(worldTimeline, /gridTemplateColumns/);
  assert.match(worldTimeline, /bottom-\[calc\(50%\+38px\)\]/);
  assert.match(worldTimeline, /md:hidden/);
  assert.match(worldTimeline, /FullscreenView/);
  assert.ok(worldVisualization.split("\n").length < 350);
  assert.ok(worldGraphCanvas.split("\n").length < 500);
  assert.ok(worldGraphElements.split("\n").length < 350);
  assert.ok(worldGraphLayout.split("\n").length < 500);
  assert.ok(worldTimeline.split("\n").length < 250);
});
test("genre library uses a compact tree browser with a separate detail surface", () => {
  assert.match(genrePage, /GenreTreeBrowser/);
  assert.match(genreTreeBrowser, /AssetTreeNavigator/);
  assert.match(assetTreeNavigator, /role="tree"/);
  assert.match(assetTreeNavigator, /role="treeitem"/);
  assert.match(genreTreeBrowser, /"genreCatalog"/);
  assert.match(genreTreeBrowser, /selected-genre-title/);
  assert.match(genreTreeBrowser, /lg:grid-cols-\[320px_minmax\(0,1fr\)\]/);
  assert.match(genrePage, /min-h-full flex-1/);
  assert.match(assetLibrarySection, /min-h-\[32rem\]/);
  assert.match(genreTreeBrowser, /min-h-\[26rem\]/);
  assert.match(genreTreeBrowser, /fill/);
  assert.doesNotMatch(genreTreeBrowser, /max-h-\[380px\]/);
  assert.doesNotMatch(genreTreeBrowser, /min-h-\[520px\]/);
  assert.doesNotMatch(genreTreeBrowser, /shadow-(?:sm|md|lg|xl|2xl)/);
});

test("story mode library reuses the tree navigator and keeps mode contracts in the detail pane", () => {
  assert.match(storyModePage, /StoryModeTreeBrowser/);
  assert.match(storyModeTreeBrowser, /AssetTreeNavigator/);
  assert.match(storyModeTreeBrowser, /"progressionModeCatalog"/);
  assert.match(storyModeTreeBrowser, /StoryModeProfileDetails/);
  assert.match(storyModeProfileDetails, /"coreDrive"/);
  assert.match(storyModeProfileDetails, /"readerPayoff"/);
  assert.match(storyModeProfileDetails, /"advanceUnits"/);
  assert.match(storyModeProfileDetails, /"conflictCeilingLabel"/);
  assert.doesNotMatch(storyModeTreeBrowser, /shadow-(?:sm|md|lg|xl|2xl)/);
});

test("writing formula keeps a compact asset list and reveals the selected profile in place", () => {
  assert.match(writingFormulaLanding, /"chooseAStyleToEditItApplyItOr"/);
  assert.match(writingFormulaLanding, /showDetails \? \(/);
  assert.match(writingFormulaLanding, /"feelAndIdentity"/);
  assert.match(writingFormulaLanding, /"ruleSummaries"/);
  assert.match(writingFormulaLanding, /"styleOverview"/);
  assert.match(writingFormulaLanding, /"editSettings"/);
  assert.match(writingFormulaLanding, /"applyAndTest"/);
  assert.match(writingFormulaLanding, /"reduceAiTone"/);
  assert.doesNotMatch(writingFormulaLanding, /xl:sticky xl:top-4/);
  assert.match(writingFormulaCreateDialog, /"startWithAReadingExperience"/);
  assert.match(writingFormulaCreateDialog, /"startFromATemplate"/);
  assert.match(writingFormulaCreateDialog, /"describeAnIdea"/);
  assert.match(writingFormulaCreateDialog, /"learnFromSourceMaterial"/);
  assert.match(writingFormulaCreateDialog, /"buildAStyleWithAi"/);
  assert.ok(writingFormulaLanding.split("\n").length < 450);
  assert.ok(writingFormulaWorkbench.split("\n").length < 350);
  assert.ok(writingFormulaCreateDialog.split("\n").length < 700);
});

test("story mode creation keeps AI assistance beside a grouped, independently scrolling draft", () => {
  assert.match(storyModePage, /StoryModeCreateDialog/);
  assert.match(storyModeCreateDialog, /AppDialogContent/);
  assert.match(storyModeCreateDialog, /lg:grid-cols-\[340px_minmax\(0,1fr\)\]/);
  assert.match(storyModeCreateDialog, /lg:overflow-y-auto/);
  assert.match(storyModeCreateDialog, /"letAiDraft"/);
  assert.match(storyModeCreateDialog, /"simultaneousChildren"/);
  assert.match(storyModeCreateDialog, /"advancedManualPrompt"/);
  assert.doesNotMatch(storyModeCreateDialog, /max-h-\[90vh\].*overflow-auto/);

  for (const section of ["coreExperience", "progressionRhythm", "boundariesAndDriftPrevention"]) {
    assert.match(storyModeProfileFields, new RegExp(section));
  }
});

test("story mode expansion recommends distinct additions from the existing library", () => {
  assert.match(storyModePage, /StoryModeExpansionDialog/);
  assert.match(storyModePage, /generateStoryModeExpansion/);
  assert.match(storyModePage, /"expandAdvanceMode"/);
  assert.match(storyModeExpansionDialog, /"expansionScope"/);
  assert.match(storyModeExpansionDialog, /"recommendNewDirections"/);
  assert.match(storyModeExpansionDialog, /"progressionAndRewardSummary"/);
  assert.match(storyModeExpansionDialog, /"addToModeLibrary"/);
  assert.doesNotMatch(storyModeExpansionDialog, /shadow-(?:sm|md|lg|xl|2xl)/);
});
