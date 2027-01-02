import type {
  GenerationContextPackage,
  RuntimeStyleDetectionReport,
} from "@ai-novel/shared/types/chapterRuntime";
import { StyleDetectionService } from "../../styleEngine/StyleDetectionService";
import { StyleRewriteService } from "../../styleEngine/StyleRewriteService";
import type { ChapterRuntimeRequestInput } from "./chapterRuntimeSchema";
import { PostGenerationStyleReviewPolicyResolver } from "./PostGenerationStyleReviewPolicyResolver";

export interface StyleReviewResult {
  signalScan?: import("@ai-novel/shared/types/styleEngine").StyleSignalScan;
  report: RuntimeStyleDetectionReport | null;
  autoRewritten: boolean;
  originalContent: string | null;
  finalContent: string;
}

export interface PostGenerationStyleReviewInput {
  novelId: string;
  chapterId: string;
  request: ChapterRuntimeRequestInput;
  contextPackage: GenerationContextPackage;
  content: string;
}

interface PostGenerationStyleReviewRunnerDeps {
  styleDetectionService?: Pick<StyleDetectionService, "check">;
  styleRewriteService?: Pick<StyleRewriteService, "rewrite">;
  postGenerationStyleReviewPolicyResolver?: Pick<PostGenerationStyleReviewPolicyResolver, "resolve">;
}

export class PostGenerationStyleReviewRunner {
  private readonly deps: Required<PostGenerationStyleReviewRunnerDeps>;

  constructor(deps: PostGenerationStyleReviewRunnerDeps = {}) {
    this.deps = {
      styleDetectionService: deps.styleDetectionService ?? new StyleDetectionService(),
      styleRewriteService: deps.styleRewriteService ?? new StyleRewriteService(),
      postGenerationStyleReviewPolicyResolver: deps.postGenerationStyleReviewPolicyResolver
        ?? new PostGenerationStyleReviewPolicyResolver(),
    };
  }

  async run(input: PostGenerationStyleReviewInput): Promise<StyleReviewResult> {
    const policy = await this.deps.postGenerationStyleReviewPolicyResolver.resolve(input.novelId).catch(() => ({
      enabled: true,
    }));
    if (!policy.enabled) {
      return {
        report: null,
        autoRewritten: false,
        originalContent: null,
        finalContent: input.content,
      };
    }

    if (!input.contextPackage.styleContext?.compiledBlocks) {
      return {
        report: null,
        autoRewritten: false,
        originalContent: null,
        finalContent: input.content,
      };
    }

    const source = {
      content: input.content,
      novelId: input.novelId,
      chapterId: input.chapterId,
      taskStyleProfileId: input.request.taskStyleProfileId,
    };
    let report: Awaited<ReturnType<StyleDetectionService["check"]>>;
    try {
      report = await this.deps.styleDetectionService.check({
        ...source,
        provider: input.request.provider,
        model: input.request.model,
        temperature: 0.2,
      });
    } catch (error) {
      console.warn("[chapter-runtime] style detection unavailable", { chapterId: input.chapterId, errorType: error instanceof Error ? error.name : "unknown" });
      return {
        report: null,
        autoRewritten: false,
        originalContent: null,
        finalContent: input.content,
      };
    }

    const rewritableIssues = report.violations.filter((item) => item.canAutoRewrite && item.suggestion.trim());
    const shouldAutoRewrite = report.canAutoRewrite
      && rewritableIssues.length > 0
      && report.riskScore >= 35;

    if (!shouldAutoRewrite) {
      return {
        report,
        autoRewritten: false,
        originalContent: null,
        finalContent: input.content,
      };
    }

    const writeContext = input.contextPackage.chapterWriteContext;
    const factLines: string[] = [];
    if (writeContext?.chapterMission?.objective) {
      factLines.push(`本章核心目标：${writeContext.chapterMission.objective}`);
    }
    if (writeContext?.characterHardFacts?.length) {
      factLines.push(
        "登场人物硬事实：",
        ...writeContext.characterHardFacts.slice(0, 6).map((item) => (
          `- ${item.name}：${[item.currentState, item.currentGoal, item.currentLocation].filter(Boolean).join(" | ") || item.role}`
        )),
      );
    }
    if (writeContext?.previousChapterTail) {
      factLines.push(`上章尾段承接：${writeContext.previousChapterTail.slice(-180)}`);
    }
    const factContextText = factLines.filter(Boolean).join("\n");
    const protectedTerms = (writeContext?.characterHardFacts ?? [])
      .map((item) => item.name.trim())
      .filter(Boolean);

    try {
      const rewritten = await this.deps.styleRewriteService.rewrite({
        ...source,
        ...(factContextText ? { factContextText } : {}),
        ...(protectedTerms.length > 0 ? { protectedTerms } : {}),
        issues: rewritableIssues.map((item) => ({
          ruleName: item.ruleName,
          excerpt: item.excerpt,
          suggestion: item.suggestion,
        })),
        provider: input.request.provider,
        model: input.request.model,
        temperature: Math.min(input.request.temperature ?? 0.5, 0.7),
      }, { source, report });
      const finalContent = rewritten.content.trim() ? rewritten.content : input.content;
      const autoRewritten = finalContent.trim() !== input.content.trim();
      return {
        report,
        autoRewritten,
        originalContent: autoRewritten ? input.content : null,
        finalContent,
      };
    } catch (error) {
      console.warn("[chapter-runtime] style rewrite unavailable", { chapterId: input.chapterId, errorType: error instanceof Error ? error.name : "unknown" });
      return {
        report,
        autoRewritten: false,
        originalContent: null,
        finalContent: input.content,
      };
    }
  }
}
