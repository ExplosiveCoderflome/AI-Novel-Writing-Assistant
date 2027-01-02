import type { WritingLanguage } from "@ai-novel/shared/types/novel";
import { writingTargetOrDefault } from "../../platform/llm/execution/WritingModelScope";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import type { CompiledStylePromptBlocks } from "@ai-novel/shared/types/styleEngine";
import { runTextPrompt } from "../../prompting/core/promptRunner";
import { styleGenerationPrompt } from "../../prompting/prompts/style/style.prompts";
import { StyleRuntimeResolver } from "./StyleRuntimeResolver";

interface TestWriteInput {
  writingLanguage?: WritingLanguage;
  styleProfileId: string;
  mode: "generate" | "rewrite";
  topic?: string;
  sourceText?: string;
  targetLength?: number;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
}

export class StyleGenerationService {
  private readonly resolver = new StyleRuntimeResolver();

  async testWrite(input: TestWriteInput): Promise<{
    output: string;
    compiledBlocks: CompiledStylePromptBlocks;
  }> {
    const resolved = await this.resolver.resolve({ styleProfileId: input.styleProfileId, writingLanguage: input.writingLanguage });
    if (!resolved.context.compiledBlocks) {
      throw new Error("该写法没有可执行规则。");
    }

    const targetLength = input.targetLength ?? 1200;
    const result = await runTextPrompt({
      asset: styleGenerationPrompt,
      promptInput: {
        styleBlock: resolved.context.compiledBlocks.style,
        characterBlock: resolved.context.compiledBlocks.character,
        antiAiBlock: resolved.context.compiledBlocks.antiAi,
        selfCheckBlock: resolved.context.compiledBlocks.selfCheck,
        mode: input.mode,
        sourceText: input.sourceText,
        topic: input.topic,
        targetLength,
      },
      options: {
        writingLanguage: resolved.writingLanguage,
        ...writingTargetOrDefault(input),
        temperature: input.temperature ?? 0.7,
      },
    });

    return {
      output: result.output.trim(),
      compiledBlocks: resolved.context.compiledBlocks,
    };
  }
}
