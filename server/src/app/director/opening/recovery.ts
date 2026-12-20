import {prisma} from "../../../db/prisma";
import {AppError} from "../../../middleware/errorHandler";
import {isBuiltinLLMProvider} from "@ai-novel/shared/types/llm";
import {isDemoSandbox} from "../../../platform/deployment/demo/config";
import {parseSeedPayload} from "../../../services/novel/workflow/novelWorkflow.shared";
import {parsePayload, toAcceptedResponse, type DirectorCommandPayload} from "../../../services/novel/director/commands/DirectorCommandServiceHelpers";

type RetryModel = { provider: string; model: string };

const requestKeys = new Map<string, keyof DirectorCommandPayload>([
  ["generate_candidates", "candidatesRequest"],
  ["refine_candidates", "refinementRequest"],
  ["patch_candidate", "candidatePatchRequest"],
  ["refine_titles", "titleRefineRequest"],
  ["confirm_candidate", "confirmRequest"],
]);

// A candidate command initializes the same task again. Its model must match the
// pre-book seed, including any effective override, before the worker can start.
function rebindOpeningSeed(json: string | null, selected: RetryModel): string {
  const seed = parseSeedPayload<{ llmOverride?: Record<string, unknown> }>(json);
  if (!seed || typeof seed !== "object" || Array.isArray(seed)) {
    throw new AppError("开书设置无法读取，请检查任务记录。", 409, { uiMessage: { key: "serviceErrors:invalidOpeningSeed" } });
  }
  if (seed.llmOverride) {
    seed.llmOverride = { ...seed.llmOverride, ...selected };
  }
  return JSON.stringify({ ...seed, ...selected });
}

/** Explicit recovery of the latest pre-book command. Historical failure rows remain unchanged. */
export async function prepareOpeningRetry(taskId: string, modelOverride?: RetryModel) {
  return prisma.$transaction(async tx => {
    const task = await tx.novelWorkflowTask.findUnique({where:{id:taskId}});
    if (!task || task.lane !== "auto_director") throw new AppError("找不到可重试的开书任务。",404, { uiMessage: { key: "serviceErrors:noBookSetupTaskIsAvailableToRetry" } });
    if (task.novelId) throw new AppError("请在小说导演台继续创作。",409, { uiMessage: { key: "serviceErrors:continueWritingInTheBooksDirectorWorkspace" } });
    if (task.directorVersion !== "v2") throw new AppError("请从导演 V1 开书页面恢复这项任务。",409, { uiMessage: { key: "serviceErrors:resumeThisTaskFromTheDirectorV1BookSetupPage" } });
    let failed = await tx.directorRunCommand.findFirst({where:{taskId},orderBy:[{createdAt:"desc"},{id:"desc"}]});
    const requestKey = failed ? requestKeys.get(failed.commandType) : undefined;
    if (!failed || !requestKey) throw new AppError("当前任务没有可重试的开书操作。",409, { uiMessage: { key: "serviceErrors:thisTaskHasNoBookSetupActionToRetry" } });
    const now = new Date();
    if (["leased","running"].includes(failed.status) && failed.leaseExpiresAt && failed.leaseExpiresAt <= now) {
      const expired = await tx.directorRunCommand.updateMany({where:{id:failed.id,status:failed.status,leaseOwner:failed.leaseOwner,leaseExpiresAt:failed.leaseExpiresAt},
        data:{status:"stale",finishedAt:now,errorMessage:"开书操作中断，请重试。",leaseOwner:null,leaseExpiresAt:null}});
      if (expired.count !== 1) throw new AppError("开书操作状态已更新，请刷新后重试。",409, { uiMessage: { key: "serviceErrors:theBookSetupStatusChangedRefreshAndTryAgain" } });
      failed = await tx.directorRunCommand.findUniqueOrThrow({where:{id:failed.id}});
    }
    if (["queued","leased","running"].includes(failed.status) && !task.pendingManualRecovery) return toAcceptedResponse(failed);
    if (!["failed","stale"].includes(failed.status)) throw new AppError("请等待本次开书操作结束，再重试。",409, { uiMessage: { key: "serviceErrors:waitForTheCurrentBookSetupActionToFinishBefore" } });
    const idempotencyKey = `opening-retry:${failed.id}`;
    const replay = await tx.directorRunCommand.findUnique({where:{taskId_commandType_idempotencyKey:{taskId,commandType:failed.commandType,idempotencyKey}}});
    if (replay) return toAcceptedResponse(replay);
    const payload = parsePayload(failed.payloadJson);
    const request = payload[requestKey];
    if (!request || typeof request !== "object" || Array.isArray(request)) {
      throw new AppError("当前任务没有可重试的开书操作。", 409, { uiMessage: { key: "serviceErrors:thisTaskHasNoBookSetupActionToRetry" } });
    }
    // Demo sessions always use their server-managed model.
    const selected = isDemoSandbox() ? undefined : modelOverride;
    const provider = selected?.provider ?? ("provider" in request ? request.provider : undefined);
    if (provider && !isDemoSandbox()) {
      const config = await tx.aPIKey.findUnique({ where: { provider }, select: { isActive: true } });
      if (config ? !config.isActive : !isBuiltinLLMProvider(provider)) {
        throw new AppError("该供应商已停用或移除，请选择其他模型重试。", 409, { uiMessage: { key: "serviceErrors:openingProviderUnavailable" } });
      }
    }
    const payloadJson = selected
      ? JSON.stringify({ ...payload, [requestKey]: { ...request, ...selected } })
      : failed.payloadJson;
    const seed = selected ? { seedPayloadJson: rebindOpeningSeed(task.seedPayloadJson, selected) } : {};
    const command = await tx.directorRunCommand.create({
      data: { taskId, commandType: failed.commandType, idempotencyKey, payloadJson },
    });
    await tx.novelWorkflowTask.update({
      where: { id: taskId, novelId: null, directorVersion: "v2", seedPayloadJson: task.seedPayloadJson },
      data: { ...seed, status: "queued", pendingManualRecovery: false, lastError: null,
        cancelRequestedAt: null, heartbeatAt: now, finishedAt: null },
    });
    return toAcceptedResponse(command);
  });
}
