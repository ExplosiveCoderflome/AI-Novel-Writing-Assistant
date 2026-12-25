import type { Prisma } from "@prisma/client";
import {prisma} from "../../../db/prisma";
import {DirectorCommandExecutor} from "../../../services/novel/director/commands/DirectorCommandExecutor";
import {DirectorCommandService} from "../../../services/novel/director/commands/DirectorCommandService";
import {launchNewDirectorBook} from "../newBook";
import { describeOpeningModel, openingRequest, requireAvailable, retryChanged } from "./retryModels";

const commands = new Set(["generate_candidates","refine_candidates","patch_candidate","refine_titles","confirm_candidate"]);
const active = new Set<string>();

/** Only command ids accepted by an explicit opening request are executed. No scan of historical production. */
export function scheduleOpeningCommand(commandId: string): void {
  if (active.has(commandId)) return;
  active.add(commandId);
  void executeOpeningCommand(commandId).catch(error => console.error("[director.opening] command stopped",error instanceof Error ? error.message : "unknown error"))
    .finally(() => active.delete(commandId));
}

export async function executeOpeningCommand(commandId: string): Promise<void> {
  const service = new DirectorCommandService();
  const command = await service.getCommandById(commandId);
  if (!command || !commands.has(command.commandType)) return;
  const task = await prisma.novelWorkflowTask.findUniqueOrThrow({where:{id:command.taskId}});
  if (task.directorVersion !== "v2") return;
  if (task.novelId && !(command.commandType === "confirm_candidate" && task.novelId === `director-opening-book-${task.id}`)) return;
  if (task.cancelRequestedAt || task.pendingManualRecovery || task.status === "cancelled") return;
  const owner = `opening-${process.pid}-${commandId}`, leaseMs = 120_000, now = new Date();
  const taskScope: Prisma.NovelWorkflowTaskWhereInput = {
    id: task.id, lane: "auto_director", directorVersion: "v2", directorEpoch: task.directorEpoch,
    novelId: task.novelId, cancelRequestedAt: null, pendingManualRecovery: false,
    status: { notIn: task.novelId ? ["cancelled"] : ["cancelled", "succeeded"] },
  };
  const liveLease = () => ({
    id: commandId, taskId: task.id, leaseOwner: owner, status: "running", leaseExpiresAt: { gt: new Date() },
  });
  const taskWriteGuard = () => ({ ...taskScope, directorCommands: { some: liveLease() } });
  const claimed = await prisma.directorRunCommand.updateMany({
    where: { id: commandId, status: "queued", task: taskScope },
    data: { status: "running", startedAt: now, leaseOwner: owner, leaseExpiresAt: new Date(now.getTime() + leaseMs), attempt: { increment: 1 } },
  });
  if (claimed.count !== 1) return;
  const renewal = setInterval(() => void prisma.directorRunCommand.updateMany({
    where: { ...liveLease(), task: taskScope }, data: { leaseExpiresAt: new Date(Date.now() + leaseMs) },
  }).catch(error => console.error("[director.opening] lease renewal failed", error)), 30_000);
  renewal.unref();
  try {
    if (command.idempotencyKey.startsWith("opening-retry:")) {
      const { input } = openingRequest(command);
      if (input.provider && input.model) {
        requireAvailable(await describeOpeningModel(prisma, {
          source: "original", provider: input.provider, model: input.model,
        }));
      }
    }
    if (command.commandType === "confirm_candidate") {
      const input = service.parseCommandPayload(command).confirmRequest;
      if (!input) throw new Error("开书确认缺少选定方向。");
      const { novel } = await launchNewDirectorBook(input, task.id, "original_opening", async (tx = prisma) => {
        if (!await tx.novelWorkflowTask.findFirst({ where: taskWriteGuard(), select: { id: true } })) throw retryChanged();
      });
      await prisma.$transaction(async tx => {
        const finishedAt = new Date();
        const result = await tx.directorRunCommand.updateMany({
          where: liveLease(), data: { status: "succeeded", finishedAt, leaseExpiresAt: null, errorMessage: null },
        });
        if (result.count !== 1) throw retryChanged();
        const attached = await tx.novelWorkflowTask.updateMany({
          where: taskScope,
          data: {
            novelId: novel.id, status: "succeeded", progress: 1, finishedAt, directorEpoch: novel.directorEpoch ?? 0,
            checkpointType: null, checkpointSummary: null, currentItemKey: "opening_complete", currentItemLabel: "进入小说导演台继续创作",
            resumeTargetJson: JSON.stringify({ route: "/lab/director/:novelId", novelId: novel.id }),
          },
        });
        if (attached.count !== 1) throw retryChanged();
      });
    } else {
      const outcome = await new DirectorCommandExecutor({ taskWriteGuard }).execute(commandId, {openingOnly: true});
      if (outcome === "cancelled") {await service.markCommandCancelled(commandId,owner);return;}
      const completed = await prisma.directorRunCommand.updateMany({
        where: { ...liveLease(), task: taskScope },
        data: { status: "succeeded", finishedAt: new Date(), leaseExpiresAt: null, errorMessage: null },
      });
      if (completed.count !== 1) throw retryChanged();
    }
  } catch(error) {
    // A late error from an expired worker must not lock its replacement or undo cancellation.
    const message = error instanceof Error ? error.message : String(error);
    const finishedAt = new Date();
    await prisma.$transaction(async tx => {
      const failed = await tx.directorRunCommand.updateMany({
        where: liveLease(),
        data: { status: "failed", leaseExpiresAt: null, finishedAt, errorMessage: message },
      });
      if (!failed.count) return;
      const paused = await tx.novelWorkflowTask.updateMany({
        where: { ...taskScope, novelId: null },
        data: { status: "failed", pendingManualRecovery: true, lastError: message, heartbeatAt: null },
      });
      if (paused.count) await tx.directorStepRun.updateMany({
        where: { taskId: task.id, status: "running" }, data: { status: "failed", finishedAt, error: message },
      });
    });
    throw error;
  } finally {clearInterval(renewal);}
}
