import type { UiMessage } from "@ai-novel/shared/types/api";
import type {
  FirstNovelMilestone, FirstNovelMilestoneKey, FirstNovelOnboardingProjection, QuickSetupStatus,
} from "@ai-novel/shared/types/onboarding";
import { runtimeCapabilities } from "../../../../platform/deployment/demo";
import { readFinishedWork } from "../infrastructure/finishedWork";
import { getQuickSetupStatus } from "./QuickSetupService";
import { navigate, readCurrentWork, type Recommendation } from "./firstNovelProgress";

type Projection = FirstNovelOnboardingProjection;
type FinishedWork = NonNullable<Awaited<ReturnType<typeof readFinishedWork>>>;

function startingRecommendation(ready: boolean): Recommendation {
  if (ready) {
    return {
      currentMilestone: "idea_direction", headline: "用一句灵感开始第一本小说", headlineUiMessage: {"key":"onboarding:guideStartIdea","fallback":"用一句灵感开始第一本小说"},
      description: "写下想讲的故事，AI 会给你几个方向供选择。", descriptionUiMessage: {"key":"onboarding:guideStartIdeaDescription","fallback":"写下想讲的故事，AI 会给你几个方向供选择。"},
      reason: "选定方向后，AI 会用它来规划和写作。", reasonUiMessage: {"key":"onboarding:guideStartIdeaReason","fallback":"选定方向后，AI 会用它来规划和写作。"},
      primaryAction: navigate("从一句灵感开始", "/novels/auto-director", {"key":"onboarding:guideStartIdeaAction","fallback":"从一句灵感开始"}),
    };
  }
  return {
    currentMilestone: "environment", headline: "连接你的创作模型", headlineUiMessage: {"key":"onboarding:guideConnectModel","fallback":"连接你的创作模型"},
    description: "选择一个文本模型，用它来规划故事、写正文和审校。", descriptionUiMessage: {"key":"onboarding:guideConnectModelDescription","fallback":"选择一个文本模型，用它来规划故事、写正文和审校。"},
    reason: "开始生成故事前，需要先完成模型配置。", reasonUiMessage: {"key":"onboarding:guideConnectModelReason","fallback":"开始生成故事前，需要先完成模型配置。"},
    primaryAction: { label: "配置创作模型", labelUiMessage: {"key":"onboarding:guideConnectModelAction","fallback":"配置创作模型"}, route: "/help", kind: "open_quick_setup" },
  };
}

function readingRecommendation({ novel, chapter }: FinishedWork): Recommendation {
  const root = `/novels/${encodeURIComponent(novel.id)}`;
  if (!chapter) {
    return {
      currentMilestone: "first_chapter", headline: "短篇成稿可以阅读了", headlineUiMessage: {"key":"onboarding:guideShortStoryReadable","fallback":"短篇成稿可以阅读了"},
      description: `《${novel.title}》的全文已保存，可以在短篇工作室阅读和导出。`, descriptionUiMessage: {key: "onboarding:guideShortStoryReadableDescription", params: {title: novel.title}, fallback: `《${novel.title}》的全文已保存，可以在短篇工作室阅读和导出。`},
      reason: "连续阅读整篇作品，可以检查故事从开头到结尾的效果。", reasonUiMessage: {"key":"onboarding:guideShortStoryReadableReason","fallback":"连续阅读整篇作品，可以检查故事从开头到结尾的效果。"},
      primaryAction: navigate("阅读短篇成稿", `${root}/story`, {"key":"onboarding:guideReadShortStory","fallback":"阅读短篇成稿"}),
    };
  }
  const chapterId = encodeURIComponent(chapter.id);
  return {
    currentMilestone: "first_chapter", headline: "第一章可以阅读了", headlineUiMessage: {"key":"onboarding:guideFirstChapterReadable","fallback":"第一章可以阅读了"},
    description: `打开《${novel.title}》的首章《${chapter.title}》，查看已保存的正文。`, descriptionUiMessage: {key: "onboarding:guideFirstChapterReadableDescription", params: {title: novel.title, title2: chapter.title}, fallback: `打开《${novel.title}》的首章《${chapter.title}》，查看已保存的正文。`},
    reason: "读完开篇后，可以回到作品接着创作或导出。", reasonUiMessage: {"key":"onboarding:guideFirstChapterReadableReason","fallback":"读完开篇后，可以回到作品接着创作或导出。"},
    primaryAction: navigate("阅读第一章", novel.creationExperience === "simple"
      ? `${root}/simple?chapterId=${chapterId}` : `${root}/chapters/${chapterId}`, {"key":"onboarding:guideReadFirstChapter","fallback":"阅读第一章"}),
  };
}

function milestonesFor(next: Recommendation, setup: QuickSetupStatus, novel: Projection["novel"], finished: FinishedWork | null): FirstNovelMilestone[] {
  const short = novel?.narrativeForm === "short_story";
  const definitions: Array<Pick<FirstNovelMilestone, "key" | "title" | "description" | "titleUiMessage" | "descriptionUiMessage">> = [
    { key: "environment", title: "创作环境", titleUiMessage: {"key":"onboarding:guideEnvironmentTitle","fallback":"创作环境"}, description: "连接用于构思、写作和审校的文本模型。", descriptionUiMessage: {"key":"onboarding:guideEnvironmentDescription","fallback":"连接用于构思、写作和审校的文本模型。"} },
    { key: "idea_direction", title: "灵感与方向", titleUiMessage: {"key":"onboarding:guideIdeaTitle","fallback":"灵感与方向"}, description: "写下一句话灵感，从 AI 提供的方向中选择想写的故事。", descriptionUiMessage: {"key":"onboarding:guideIdeaDescription","fallback":"写下一句话灵感，从 AI 提供的方向中选择想写的故事。"} },
    { key: "preparation", title: "创作准备", titleUiMessage: {"key":"onboarding:guidePreparationTitle","fallback":"创作准备"}, description: short ? "AI 为这篇故事安排结构和分节。" : "AI 准备故事、角色和章节规划。", descriptionUiMessage: short ? {"key":"onboarding:guideShortPreparationDescription","fallback":"AI 为这篇故事安排结构和分节。"} : {"key":"onboarding:guideNovelPreparationDescription","fallback":"AI 准备故事、角色和章节规划。"} },
    { key: "first_chapter", title: short ? "短篇成稿" : "首章成稿", titleUiMessage: short ? {"key":"onboarding:guideShortDraftTitle","fallback":"短篇成稿"} : {"key":"onboarding:guideFirstDraftTitle","fallback":"首章成稿"}, description: short ? "打开短篇工作室，阅读和导出全文。" : "打开第一章，阅读保存的正文。", descriptionUiMessage: short ? {"key":"onboarding:guideShortDraftDescription","fallback":"打开短篇工作室，阅读和导出全文。"} : {"key":"onboarding:guideFirstDraftDescription","fallback":"打开第一章，阅读保存的正文。"} },
  ];
  const index = definitions.findIndex(item => item.key === next.currentMilestone);
  const summaries: Partial<Record<FirstNovelMilestoneKey, string>> = {
    environment: setup.readyForCreation ? [setup.selectedProvider, setup.selectedModel].filter(Boolean).join(" · ") : undefined,
    idea_direction: novel ? `《${novel.title}》` : undefined,
    first_chapter: finished ? finished.chapter?.title ?? "完整短篇可阅读" : undefined,
  };
  return definitions.map((item, position) => ({
    ...item,
    status: finished ? "completed"
      : item.key === "environment" && !setup.readyForCreation && position < index ? "pending"
      : position < index ? "completed" : position > index ? "pending" : next.attention ? "attention" : "current",
    resultSummary: summaries[item.key] || null,
    resultSummaryUiMessage: item.key === "first_chapter" && finished && !finished.chapter
      ? {key: "onboarding:guideFullShortStoryReadable", fallback: "完整短篇可阅读"} : undefined,
  }));
}

function optionalEnhancements(): Projection["optionalEnhancements"] {
  const { features } = runtimeCapabilities();
  const items: Projection["optionalEnhancements"] = [];
  if (features.rag) {
    items.push({ key: "knowledge", title: "知识库", titleUiMessage: {"key":"onboarding:guideKnowledgeTitle","fallback":"知识库"}, description: "为后续创作保留参考资料和长期设定。", descriptionUiMessage: {"key":"onboarding:guideKnowledgeDescription","fallback":"为后续创作保留参考资料和长期设定。"}, route: "/knowledge" });
  }
  items.push({ key: "style", title: "写法引擎", titleUiMessage: {"key":"onboarding:guideStyleTitle","fallback":"写法引擎"}, description: "从喜欢的文风样本中提取写法，供后续写作使用。", descriptionUiMessage: {"key":"onboarding:guideStyleDescription","fallback":"从喜欢的文风样本中提取写法，供后续写作使用。"}, route: "/style-engine" });
  if (features.images) {
    items.push({ key: "image", title: "图像能力", titleUiMessage: {"key":"onboarding:guideImageTitle","fallback":"图像能力"}, description: "需要制作封面或角色图时，可在设置中配置图像模型。", descriptionUiMessage: {"key":"onboarding:guideImageDescription","fallback":"需要制作封面或角色图时，可在设置中配置图像模型。"}, route: "/settings" });
  }
  return items;
}

export async function getFirstNovelOnboardingProjection(): Promise<Projection> {
  const [setup, finished] = await Promise.all([getQuickSetupStatus(), readFinishedWork()]);
  const current = finished ? null : await readCurrentWork();
  const next = finished ? readingRecommendation(finished) : current?.recommendation ?? startingRecommendation(setup.readyForCreation);
  const book = finished?.novel ?? current?.novel;
  const novel = book ? { id: book.id, title: book.title, titleUiMessage: undefined, narrativeForm: book.narrativeForm, creationExperience: book.creationExperience } : null;
  const milestones = milestonesFor(next, setup, novel, finished);

  return {
    graduated: Boolean(finished), refreshWhileRunning: Boolean(next.refreshWhileRunning),
    currentMilestone: next.currentMilestone, completedCount: milestones.filter(item => item.status === "completed").length, totalCount: milestones.length,
    headline: next.headline, headlineUiMessage: next.headlineUiMessage, description: next.description, descriptionUiMessage: next.descriptionUiMessage, reason: next.reason, reasonUiMessage: next.reasonUiMessage, primaryAction: next.primaryAction,
    novel, directorTask: current?.directorTask ?? null, firstReadableChapter: finished?.chapter ?? null,
    milestones, optionalEnhancements: optionalEnhancements(),
  };
}
