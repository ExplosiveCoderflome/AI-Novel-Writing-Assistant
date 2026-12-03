import type { UiMessage } from "@ai-novel/shared/types/api";
import type { FirstNovelOnboardingProjection } from "@ai-novel/shared/types/onboarding";

/** The server can see the visitor's book, but only this tab knows whether it has a key. */
export function applyTabModelToJourney(journey: FirstNovelOnboardingProjection, hasKey: boolean): FirstNovelOnboardingProjection {
  const needsFirstConnection = !hasKey && !journey.graduated && !journey.directorTask && !journey.novel;
  const milestones = journey.milestones.map((milestone) => {
    if (milestone.key === "environment") {
      return {
        ...milestone,
        status: hasKey || journey.graduated ? "completed" as const : needsFirstConnection ? "current" as const : "pending" as const,
        description: "使用 AI 时，需要在当前标签页连接自己的模型。", descriptionUiMessage: {"key":"onboarding:guideDemoEnvironmentDescription","fallback":"使用 AI 时，需要在当前标签页连接自己的模型。"},
        resultSummary: hasKey ? "当前标签页已配置模型" : "当前标签页未连接模型",
        resultSummaryUiMessage: {key: hasKey ? "onboarding:guideDemoModelReady" : "onboarding:guideDemoModelMissing"},
      };
    }
    if (needsFirstConnection && milestone.status === "current") return { ...milestone, status: "pending" as const };
    return milestone;
  });
  return {
    ...journey,
    milestones,
    completedCount: milestones.filter((milestone) => milestone.status === "completed").length,
    ...(needsFirstConnection ? {
      currentMilestone: "environment" as const,
      headline: "连接模型，开始第一部作品", headlineUiMessage: {"key":"onboarding:guideDemoStart","fallback":"连接模型，开始第一部作品"},
      description: "填写自己的模型和 API Key，然后用一句灵感生成故事方向。", descriptionUiMessage: {"key":"onboarding:guideDemoStartDescription","fallback":"填写自己的模型和 API Key，然后用一句灵感生成故事方向。"},
      reason: "AI 生成使用当前标签页的密钥。你也可以先浏览书架。", reasonUiMessage: {"key":"onboarding:guideDemoStartReason","fallback":"AI 生成使用当前标签页的密钥。你也可以先浏览书架。"},
      primaryAction: { kind: "open_quick_setup" as const, label: "连接我的模型", labelUiMessage: {"key":"onboarding:guideDemoStartAction","fallback":"连接我的模型"}, route: "/help" },
    } : {}),
  };
}
