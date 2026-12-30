import { WRITING_LANGUAGES } from "@ai-novel/shared/types/novel";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import {
  creativeCarryoverClosenessModeSchema,
  creativeCarryoverModeSchema,
} from "@ai-novel/shared/types/creativeCarryoverContract";
import { validate } from "../../../../middleware/validate";
import { llmProviderSchema } from "../../../../llm/providerSchema";
import {
  creativeCarryoverContractService,
  type CreativeCarryoverGenerateResult,
} from "../reference";

const generateBodySchema = z.object({
  writingLanguage: z.enum(WRITING_LANGUAGES).optional(),
  mode: creativeCarryoverModeSchema,
  closenessMode: creativeCarryoverClosenessModeSchema.optional(),
  bookAnalysisId: z.string().trim().min(1),
  userIdea: z.string().trim().max(2000).optional(),
  provider: llmProviderSchema.optional(),
  model: z.string().trim().optional(),
  temperature: z.number().min(0).max(2).optional(),
});

function createAbortError(): Error {
  const error = new Error("The request was aborted.");
  error.name = "AbortError";
  return error;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const named = error as { name?: unknown; cause?: unknown };
  if (named.name === "AbortError" || named.name === "BookAnalysisRequestAbortedError") {
    return true;
  }
  if (named.cause && named.cause !== error) {
    return isAbortError(named.cause);
  }
  return false;
}

/**
 * Propagates HTTP client disconnect/close to an `AbortSignal` for the synchronous
 * carryover generation endpoint so closing or switching sources stops LLM retries.
 */
export async function runWithCarryoverRequestAbort<T>(
  req: Pick<Request, "on" | "off">,
  res: Pick<Response, "on" | "off" | "writableEnded">,
  runner: (signal: AbortSignal, isDisconnectAborted: () => boolean) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let disconnectAborted = false;
  const handleDisconnect = () => {
    if (!res.writableEnded && !controller.signal.aborted) {
      disconnectAborted = true;
      controller.abort(createAbortError());
    }
  };
  req.on("aborted", handleDisconnect);
  res.on("close", handleDisconnect);
  try {
    return await runner(controller.signal, () => disconnectAborted);
  } finally {
    req.off("aborted", handleDisconnect);
    res.off("close", handleDisconnect);
  }
}

function ok<T>(data: T, message: string): ApiResponse<T> {
  return {
    success: true,
    data,
    message,
  };
}

export function createCreativeCarryoverContractsRouter(
  service: Pick<typeof creativeCarryoverContractService, "generate"> = creativeCarryoverContractService,
) {
  const router = Router();
  router.post("/", validate({ body: generateBodySchema }), async (req, res, next) => {
    let disconnectAborted = false;
    try {
      const body = req.body as z.infer<typeof generateBodySchema>;
      const data = await runWithCarryoverRequestAbort(req, res, async (signal, isAborted) => {
        try {
          return await service.generate({ ...body, signal }) as CreativeCarryoverGenerateResult;
        } finally {
          disconnectAborted = isAborted();
        }
      });
      if (res.writableEnded || res.destroyed || disconnectAborted) {
        return;
      }
      const message = data.status === "ready"
        ? "创作承接方案已生成。"
        : "拆书材料还不够，请先补齐缺失结论。";
      res.status(200).json(ok(data, message));
    } catch (error) {
      if ((res.writableEnded || res.destroyed || disconnectAborted) && isAbortError(error)) {
        return;
      }
      next(error);
    }
  });
  return router;
}

export default createCreativeCarryoverContractsRouter();
