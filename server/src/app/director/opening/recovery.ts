import type { Prisma } from "@prisma/client";
import type { OpeningRetryRequest } from "@ai-novel/shared/types/director/openingRetry";
import { prisma } from "../../../db/prisma";
import { AppError } from "../../../middleware/errorHandler";
import { directorV2Available } from "../../../modules/novel/director-routing";
import { toAcceptedResponse } from "../../../services/novel/director/commands/DirectorCommandServiceHelpers";
import { DirectorTaskStateWriter } from "../../../services/novel/director/state/DirectorTaskStateWriter";
import { parseSeedPayload } from "../../../services/novel/workflow/novelWorkflow.shared";
import { readDirectorTaskState, serializeDirectorTaskState } from "../../../services/novel/director/state/DirectorStateReader";
import { confirmedModel, openingRequest, openingRequestKey, previewRetryModels, retryChanged } from "./retryModels";

async function readOpening(db: Prisma.TransactionClient, taskId: string) {
  const task = await db.novelWorkflowTask.findUnique({ where: { id: taskId } });
  if (!task || task.lane !== "auto_director") throw new AppError("找不到可重试的开书任务。", 404, { uiMessage: { key: "serviceErrors:noBookSetupTaskIsAvailableToRetry" } });
  if (task.novelId) throw new AppError("请在小说导演台继续创作。", 409, { uiMessage: { key: "serviceErrors:continueWritingInTheBooksDirectorWorkspace" } });
  if (task.directorVersion !== "v2") throw new AppError("请从导演 V1 开书页面恢复这项任务。", 409, { uiMessage: { key: "serviceErrors:resumeThisTaskFromTheDirectorV1BookSetupPage" } });
  if (!directorV2Available()) throw new AppError("导演 V2 未启用。", 409, { uiMessage: { key: "serviceErrors:directorV2IsDisabled" } });
  if (task.cancelRequestedAt || task.status === "cancelled" || task.status === "succeeded") throw retryChanged();
  // Legacy tasks can have no snapshot. Never turn a damaged snapshot into an empty launch.
  if (task.seedPayloadJson !== null) {
    const seed = parseSeedPayload<unknown>(task.seedPayloadJson);
    if (!seed || typeof seed !== "object" || Array.isArray(seed)) {
      throw new AppError("无法读取已保存的开书设置。请返回开书页核对设置。", 409, {
        uiMessage: { key: "serviceErrors:invalidOpeningSeed" },
      });
    }
  }
  const command = await db.directorRunCommand.findFirst({
    where: { taskId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!command || command.novelId) throw retryChanged();
  openingRequestKey(command.commandType);
  const expired = ["leased", "running"].includes(command.status) && command.leaseExpiresAt && command.leaseExpiresAt <= new Date();
  return { task, command, expired, canRetry: expired || ["failed", "stale"].includes(command.status) };
}

export async function getOpeningRetryPreview(taskId: string) {
  return prisma.$transaction(async tx => {
    const { command, canRetry } = await readOpening(tx, taskId);
    if (!canRetry) throw retryChanged();
    return previewRetryModels(tx, command);
  });
}

/** Only the latest failed pre-book action may be retried. Compare the displayed model and command at acceptance. */
export async function prepareOpeningRetry(taskId: string, request?: OpeningRetryRequest) {
  return prisma.$transaction(async tx => {
    const { task, command: failed, expired, canRetry } = await readOpening(tx, taskId);
    if (!canRetry) {
      if (!["queued", "leased", "running"].includes(failed.status) || task.pendingManualRecovery) throw retryChanged();
      if (request) {
        const { input } = openingRequest(failed);
        if (failed.idempotencyKey !== `opening-retry:${request.failedCommandId}`
          || input.provider !== request.provider || input.model !== request.model
          || (input.temperature ?? undefined) !== request.temperature) throw retryChanged();
      }
      return toAcceptedResponse(failed);
    }
    if (request && request.failedCommandId !== failed.id) throw retryChanged();
    const model = confirmedModel(await previewRetryModels(tx, failed), request);
    const { key, payload, input } = openingRequest(failed);
    if (expired) {
      const result = await tx.directorRunCommand.updateMany({
        where: { id: failed.id, status: failed.status, leaseOwner: failed.leaseOwner, leaseExpiresAt: failed.leaseExpiresAt },
        data: { status: "stale", finishedAt: new Date(), errorMessage: "开书操作中断，请重试。", leaseOwner: null, leaseExpiresAt: null },
      });
      if (result.count !== 1) throw retryChanged();
    }
    const command = await tx.directorRunCommand.create({
      data: {
        taskId, commandType: failed.commandType, idempotencyKey: `opening-retry:${failed.id}`,
        payloadJson: JSON.stringify({ ...payload, [key]: { ...input, ...model } }),
      },
    });
    const state = readDirectorTaskState(task);
    state.run.llmOverride = model;
    const result = await new DirectorTaskStateWriter().clearPendingManualRecovery({
      userCommandId: command.id,
      where: {
        id: taskId, novelId: null, directorVersion: "v2", directorEpoch: task.directorEpoch,
        status: task.status, pendingManualRecovery: task.pendingManualRecovery, cancelRequestedAt: null,
        seedPayloadJson: task.seedPayloadJson, updatedAt: task.updatedAt,
      },
      data: {
        status: "queued", lastError: null, heartbeatAt: new Date(), finishedAt: null,
        checkpointType: null, checkpointSummary: null,
        seedPayloadJson: serializeDirectorTaskState(state),
      },
    }, { transaction: tx });
    if (result.count !== 1) throw retryChanged();
    return toAcceptedResponse(command);
  });
}
