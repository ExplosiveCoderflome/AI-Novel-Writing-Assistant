import { isLocalAgent, LOCAL_AGENT_NAMES } from "@ai-novel/shared/types/localAgents";
import { savedAgent } from "../../../llm/localAgents";
import type { Prisma } from "@prisma/client";
import type { OpeningRetryModel, OpeningRetryOption, OpeningRetryPreview, OpeningRetryRequest } from "@ai-novel/shared/types/director/openingRetry";
import { z } from "zod";
import { readPlannerModel } from "../../../llm/modelRouter";
import {
  getProviderEnvApiKey, isBuiltInProvider, PROVIDERS, providerRequiresApiKey,
} from "../../../llm/providers";
import { AppError } from "../../../middleware/errorHandler";
import { isDemoSandbox } from "../../../platform/deployment/demo/config";
import { getLLMSelectionSettings } from "../../../services/settings/LLMSelectionSettingsService";
import { parsePayload, type DirectorCommandPayload } from "../../../services/novel/director/commands/DirectorCommandServiceHelpers";

export const retryRequestSchema = z.union([
  z.object({
    failedCommandId: z.string().trim().min(1),
    source: z.enum(["original", "current", "route"]),
    provider: z.string().trim().min(1),
    model: z.string().trim().min(1),
    temperature: z.number().finite().optional(),
  }).strict(),
  z.object({}).strict().transform(() => undefined),
]);

const requestKeys = new Map<string, keyof DirectorCommandPayload>([
  ["generate_candidates", "candidatesRequest"],
  ["refine_candidates", "refinementRequest"],
  ["patch_candidate", "candidatePatchRequest"],
  ["refine_titles", "titleRefineRequest"],
  ["confirm_candidate", "confirmRequest"],
]);

type OpeningCommand = { id: string; commandType: string; payloadJson: string | null };

export function openingRequestKey(commandType: string) {
  const key = requestKeys.get(commandType);
  if (!key) throw new AppError("当前任务没有可重试的开书操作。", 409, {
    uiMessage: { key: "serviceErrors:thisTaskHasNoBookSetupActionToRetry" },
  });
  return key;
}

export function openingRequest(command: OpeningCommand) {
  const key = openingRequestKey(command.commandType);
  const payload = parsePayload(command.payloadJson);
  const input = payload[key];
  if (!input || typeof input !== "object" || Array.isArray(input)
    || ("provider" in input && input.provider != null && typeof input.provider !== "string")
    || ("model" in input && input.model != null && typeof input.model !== "string")
    || ("temperature" in input && input.temperature != null && !Number.isFinite(input.temperature))) {
    throw new AppError("开书请求不完整，请返回开书页核对设置。", 409, {
      uiMessage: { key: "serviceErrors:directorCandidateGenerationPayloadIsMissing" },
    });
  }
  return { key, payload, input: input as { provider?: string; model?: string; temperature?: number } };
}

export function retryChanged() {
  return new AppError("开书任务或模型设置已变更，请刷新后重新选择。", 409, {
    code: "OPENING_RETRY_CHANGED", uiMessage: { key: "serviceErrors:openingRetryChanged" },
  });
}

export function requireAvailable(option: OpeningRetryOption | undefined): asserts option is OpeningRetryOption {
  if (!option || option.unavailable) {
    throw new AppError("所选供应商已停用或配置不完整，请重新选择模型。", 409, {
      code: "OPENING_RETRY_MODEL_UNAVAILABLE", uiMessage: { key: "serviceErrors:openingRetryUnavailable" },
    });
  }
}

/** Match the connection requirements of the model settings page. No network probes or credentials in previews. */
export async function describeOpeningModel(
  db: Pick<Prisma.TransactionClient, "aPIKey">,
  choice: OpeningRetryModel,
): Promise<OpeningRetryOption> {
  const { provider } = choice;
  if (isDemoSandbox()) return { ...choice, providerName: provider, unavailable: null };
  if (isLocalAgent(provider)) {
    const enabled = await savedAgent(provider, db);
    return { ...choice, providerName: LOCAL_AGENT_NAMES[provider], unavailable: enabled && choice.model ? null : "disabled" };
  }
  const builtIn = isBuiltInProvider(provider) ? PROVIDERS[provider] : null;
  const config = await db.aPIKey.findUnique({
    where: { provider },
    select: { isActive: true, displayName: true, model: true, baseURL: true, key: true },
  });
  const configured = builtIn
    ? !providerRequiresApiKey(provider) || Boolean(config?.key?.trim() || getProviderEnvApiKey(provider))
    : Boolean(config?.baseURL?.trim() && config.model?.trim());
  return {
    ...choice, providerName: config?.displayName?.trim() || builtIn?.name || provider,
    unavailable: config?.isActive === false ? "disabled" : !configured || !choice.model ? "unconfigured" : null,
  };
}

export async function previewRetryModels(db: Prisma.TransactionClient, command: OpeningCommand): Promise<OpeningRetryPreview> {
  const { input } = openingRequest(command);
  const route = await readPlannerModel(db);
  const current = await getLLMSelectionSettings(db);
  // A model ID alone cannot identify the failed provider. Never label today's defaults as the original.
  const choices: OpeningRetryModel[] = [];
  if (isDemoSandbox()) choices.push({ source: "original", ...route });
  else if (input.provider?.trim() && input.model?.trim()) {
    choices.push({ source: "original", provider: input.provider.trim(), model: input.model.trim(),
      temperature: input.temperature ?? undefined });
  }
  if (current) choices.push({ source: "current", provider: current.provider, model: current.model, temperature: current.temperature });
  choices.push({ source: "route", ...route });
  return { failedCommandId: command.id, options: await Promise.all(choices.map(choice => describeOpeningModel(db, choice))) };
}

export function confirmedModel(preview: OpeningRetryPreview, request?: OpeningRetryRequest) {
  const option = preview.options.find(item => item.source === (request?.source ?? "original"));
  requireAvailable(option);
  if (request && (request.failedCommandId !== preview.failedCommandId || request.provider !== option.provider
    || request.model !== option.model || request.temperature !== option.temperature)) throw retryChanged();
  const { provider, model, temperature } = option;
  return { provider, model, ...(temperature != null ? { temperature } : {}) };
}
