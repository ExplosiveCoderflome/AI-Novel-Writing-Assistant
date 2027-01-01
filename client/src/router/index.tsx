import { lazy } from "react";
import type { RouteObject } from "react-router-dom";
import { Navigate, useLocation, useRoutes } from "react-router-dom";
import AppLayout from "@/components/layout/AppLayout";
import { SettingsLayout } from "@/pages/settings/components/SettingsShell";
import { featureFlags } from "@/config/featureFlags";

const Home = lazy(() => import("@/pages/Home"));
const HelpPage = lazy(() => import("@/pages/help/HelpPage"));
const ManuscriptImportPage = lazy(() => import("@/pages/novels/manuscript/ManuscriptImportPage"));
const ManuscriptRevisionPage = lazy(() => import("@/pages/novels/manuscript/ManuscriptRevisionPage"));
const NovelList = lazy(() => import("@/pages/novels/NovelList"));
const NovelCreate = lazy(() => import("@/pages/novels/NovelCreate"));
const CreationStudioPage = lazy(() => import("@/pages/creationStudio/CreationStudioPage"));
const ShortStoryStudioPage = lazy(() => import("@/pages/shortStory/ShortStoryStudioPage"));
const AutoDirectorCreatePage = lazy(() => import("@/pages/novels/autoDirector/AutoDirectorCreatePage"));
const SimpleNovelShelfPage = lazy(() => import("@/pages/novels/simpleCreation/SimpleNovelShelfPage"));
const NovelPreview = lazy(() => import("@/pages/novels/NovelPreview"));
const NarrativeFormNovelEditRoute = lazy(() => import("@/pages/novels/NarrativeFormNovelEditRoute"));
const NovelChapterEdit = lazy(() => import("@/pages/novels/NovelChapterEdit"));
const DramaWorkspacePage = lazy(() => import("@/pages/drama/DramaWorkspacePage"));
const DramaProjectPage = lazy(() => import("@/pages/drama/DramaProjectPage"));
const ComicWorkspacePage = lazy(() => import("@/pages/comic/ComicWorkspacePage"));
const ComicProjectPage = lazy(() => import("@/pages/comic/ComicProjectPage"));
const CreativeHubPage = lazy(() => import("@/pages/creativeHub/CreativeHubPage"));
const ChatPage = lazy(() => import("@/pages/chat/ChatPage"));
const BookAnalysisPage = lazy(() => import("@/pages/bookAnalysis/BookAnalysisPage"));
const MarketRadarPage = lazy(() => import("@/pages/marketRadar/MarketRadarPage"));
const TaskCenterPage = lazy(() => import("@/pages/tasks/TaskCenterPage"));
const AutoDirectorFollowUpCenterPage = lazy(() => import("@/pages/autoDirectorFollowUps/AutoDirectorFollowUpCenterPage"));
const KnowledgePage = lazy(() => import("@/pages/knowledge/KnowledgePage"));
const GenreManagementPage = lazy(() => import("@/pages/genres/GenreManagementPage"));
const StoryModeManagementPage = lazy(() => import("@/pages/storyModes/StoryModeManagementPage"));
const TitleStudioPage = lazy(() => import("@/pages/titles/TitleStudioPage"));
const PromptWorkbenchPage = lazy(() => import("@/pages/promptWorkbench/PromptWorkbenchPage"));
const AntiAiRulesPage = lazy(() => import("@/pages/antiAiRules/AntiAiRulesPage"));
const SettingsOverviewPage = lazy(() => import("@/pages/settings/views/SettingsOverviewPage"));
const ModelsSettingsPage = lazy(() => import("@/pages/settings/views/ModelsSettingsPage"));
const ModelRoutesSettingsPage = lazy(() => import("@/pages/settings/views/ModelRoutesSettingsPage"));
const DirectorSettingsPage = lazy(() => import("@/pages/settings/views/DirectorSettingsPage"));
const AuthorMemorySettingsPage = lazy(() => import("@/pages/settings/views/AuthorMemorySettingsPage"));
const KnowledgeSettingsPage = lazy(() => import("@/pages/settings/views/KnowledgeSettingsPage"));
const MaintenanceSettingsPage = lazy(() => import("@/pages/settings/views/MaintenanceSettingsPage"));
const AppearanceSettingsPage = lazy(() => import("@/pages/settings/views/AppearanceSettingsPage"));
const WorldList = lazy(() => import("@/pages/worlds/WorldList"));
const WorldGenerator = lazy(() => import("@/pages/worlds/WorldGenerator"));
const WorldWorkspace = lazy(() => import("@/pages/worlds/WorldWorkspace"));
const WritingFormulaPage = lazy(() => import("@/pages/writingFormula/WritingFormulaPage"));
const CharacterLibrary = lazy(() => import("@/pages/characters/CharacterLibrary"));
const DirectorRunHistoryPage = lazy(() => import("@/pages/directorNext/DirectorRunHistoryPage"));
const DirectorNovelPage = lazy(() => import("@/pages/directorNext/DirectorNovelPage"));
const BookOpeningAgentPage = lazy(() => import("@/pages/directorNext/openingAgent/BookOpeningAgentPage"));
const NovelUsagePage = lazy(() => import("@/pages/novelUsage/NovelUsagePage"));
const OutlineListPage = lazy(() => import("@/pages/outlines/OutlineListPage"));
const OutlineWorkspacePage = lazy(() => import("@/pages/outlines/OutlineWorkspacePage"));
const OutlineOpenBookPage = lazy(() => import("@/pages/outlines/openBook/OutlineOpenBookPage"));

export function buildPreservedRedirectTarget(
  to: string,
  location: { search?: string; hash?: string },
): string {
  const hashIndex = to.indexOf("#");
  const rawIncomingHash = location.hash ?? "";
  const incomingHash = rawIncomingHash
    ? (rawIncomingHash.startsWith("#") ? rawIncomingHash : `#${rawIncomingHash}`)
    : "";
  const hash = hashIndex >= 0 ? to.slice(hashIndex) : incomingHash;
  const withoutHash = hashIndex >= 0 ? to.slice(0, hashIndex) : to;
  const queryIndex = withoutHash.indexOf("?");
  const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const targetSearch = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : "";
  const incomingSearch = (location.search ?? "").replace(/^\?/, "");
  let search = "";
  if (targetSearch && incomingSearch) {
    const merged = new URLSearchParams(targetSearch);
    for (const [key, value] of new URLSearchParams(incomingSearch)) merged.append(key, value);
    const serialized = merged.toString();
    search = serialized ? `?${serialized}` : "";
  } else if (targetSearch) {
    search = `?${targetSearch}`;
  } else if (incomingSearch) {
    search = `?${incomingSearch}`;
  }
  return `${pathname}${search}${hash}`;
}

function PreserveSearchRedirect({ to }: { to: string }) {
  const location = useLocation();
  return (
    <Navigate
      to={buildPreservedRedirectTarget(to, location)}
      replace
      {...(location.state != null ? { state: location.state } : {})}
    />
  );
}

const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: "help", element: <HelpPage /> },
      { path: "lab/director", element: <DirectorRunHistoryPage /> },
      { path: "lab/director/:novelId", element: <DirectorNovelPage /> },
      { path: "novels", element: <NovelList /> },
      { path: "outlines", element: <OutlineListPage /> },
      { path: "outlines/:id", element: <OutlineWorkspacePage /> },
      { path: "outlines/:id/open-book", element: <OutlineOpenBookPage /> },
      { path: "create", element: <CreationStudioPage /> },
      { path: "novels/create", element: <NovelCreate /> },
      { path: "novels/import-manuscript", element: <ManuscriptImportPage /> },
      { path: "novels/:id/revision", element: <ManuscriptRevisionPage /> },
      { path: "novels/auto-director", element: <AutoDirectorCreatePage /> },
      { path: "novels/opening-chat", element: <BookOpeningAgentPage /> },
      { path: "novels/:id/simple", element: <SimpleNovelShelfPage /> },
      { path: "novels/:id/story", element: <ShortStoryStudioPage /> },
      { path: "novels/:id/preview", element: <NovelPreview /> },
      { path: "novels/:id/ai-usage", element: <NovelUsagePage /> },
      { path: "novels/:id/edit", element: <NarrativeFormNovelEditRoute /> },
      { path: "novels/:id/chapters/:chapterId", element: <NovelChapterEdit /> },
      { path: "drama", element: <DramaWorkspacePage /> },
      { path: "drama/projects/:id", element: <DramaProjectPage /> },
      { path: "comic", element: <ComicWorkspacePage /> },
      { path: "comic/projects/:id", element: <ComicProjectPage /> },
      { path: "creative-hub", element: <CreativeHubPage /> },
      { path: "chat-legacy", element: <ChatPage /> },
      { path: "chat", element: <PreserveSearchRedirect to="/novels/opening-chat" /> },
      { path: "book-analysis", element: <BookAnalysisPage /> },
      { path: "market-radar", element: <MarketRadarPage /> },
      { path: "tasks", element: <TaskCenterPage /> },
      { path: "auto-director/follow-ups", element: <AutoDirectorFollowUpCenterPage /> },
      { path: "auto-director/follow-up-center", element: <PreserveSearchRedirect to="/auto-director/follow-ups" /> },
      { path: "auto-director/followup-center", element: <PreserveSearchRedirect to="/auto-director/follow-ups" /> },
      { path: "knowledge", element: <KnowledgePage /> },
      { path: "genres", element: <GenreManagementPage /> },
      { path: "story-modes", element: <StoryModeManagementPage /> },
      { path: "titles", element: <TitleStudioPage /> },
      { path: "prompt-workbench", element: <PromptWorkbenchPage /> },
      { path: "anti-ai-rules", element: <AntiAiRulesPage /> },
      {
        path: "settings",
        element: <SettingsLayout />,
        children: [
          { index: true, element: <SettingsOverviewPage /> },
          { path: "model-routes", element: <ModelRoutesSettingsPage /> },
          { path: "models", element: <ModelsSettingsPage /> },
          { path: "director", element: <DirectorSettingsPage /> },
          { path: "author-memory", element: <AuthorMemorySettingsPage /> },
          { path: "knowledge", element: <KnowledgeSettingsPage /> },
          { path: "maintenance", element: <MaintenanceSettingsPage /> },
          { path: "appearance", element: <AppearanceSettingsPage /> },
        ],
      },
      { path: "worlds", element: <WorldList /> },
      {
        path: "worlds/generator",
        element: featureFlags.worldWizardEnabled ? <WorldGenerator /> : <Navigate to="/worlds" replace />,
      },
      {
        path: "worlds/:id/workspace",
        element: featureFlags.worldWizardEnabled ? <WorldWorkspace /> : <Navigate to="/worlds" replace />,
      },
      { path: "style-engine", element: <WritingFormulaPage /> },
      { path: "writing-formula", element: <PreserveSearchRedirect to="/style-engine" /> },
      { path: "base-characters", element: <CharacterLibrary /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];

export default function AppRouter() {
  return useRoutes(routes);
}
