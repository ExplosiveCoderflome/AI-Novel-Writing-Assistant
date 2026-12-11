import type { ChapterStageModule } from "./types";

/**
 * Registry of pluggable chapter pipeline stages.
 * New modules can register additional stages or override existing ones cleanly
 * without modifying the stage runner.
 */
export class ChapterStageRegistry {
  private readonly stages = new Map<string, ChapterStageModule>();

  constructor(initialStages: readonly ChapterStageModule[] = []) {
    for (const stage of initialStages) {
      this.register(stage);
    }
  }

  register(stage: ChapterStageModule): this {
    if (!stage.id.trim()) {
      throw new Error("Chapter stage id must be a non-empty string.");
    }
    this.stages.set(stage.id, stage);
    return this;
  }

  get(stageId: string): ChapterStageModule | undefined {
    return this.stages.get(stageId);
  }

  has(stageId: string): boolean {
    return this.stages.has(stageId);
  }

  listIds(): string[] {
    return [...this.stages.keys()];
  }

  cloneWith(overrides: readonly ChapterStageModule[] = []): ChapterStageRegistry {
    const copy = new ChapterStageRegistry([...this.stages.values()]);
    for (const stage of overrides) {
      copy.register(stage);
    }
    return copy;
  }
}
