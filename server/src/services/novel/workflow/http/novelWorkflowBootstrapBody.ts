import { z } from "zod";
import type { DirectorTaskInitializationOptions } from "../../director/state";

export const novelWorkflowBootstrapBodySchema = z.object({
  workflowTaskId: z.string().trim().optional(),
  novelId: z.string().trim().optional(),
  lane: z.enum(["manual_create", "auto_director"]),
  title: z.string().trim().optional(),
  seedPayload: z.record(z.string(), z.unknown()).optional(),
  directorState: z.record(z.string(), z.unknown()).optional(),
});

export type NovelWorkflowBootstrapBody = Omit<
  z.infer<typeof novelWorkflowBootstrapBodySchema>,
  "seedPayload" | "directorState"
> & {
  directorState?: Record<string, unknown>;
};

export function parseNovelWorkflowBootstrapBody(input: unknown): NovelWorkflowBootstrapBody {
  const { seedPayload, directorState, ...bootstrapInput } = novelWorkflowBootstrapBodySchema.parse(input);
  return {
    ...bootstrapInput,
    directorState: directorState ?? seedPayload,
  };
}

/** Only the explicit reference adoption payload selects the narrow planning edit. */
export function novelWorkflowBootstrapOptions(input: NovelWorkflowBootstrapBody): DirectorTaskInitializationOptions {
  const state = input.directorState;
  const launch = state && "launch" in state && "run" in state ? state.launch : state;
  return input.workflowTaskId && !input.novelId && input.lane === "auto_director"
    && launch && typeof launch === "object" && Object.hasOwn(launch, "creativeCarryoverContract")
    ? { updateCandidateReference: true } : {};
}
