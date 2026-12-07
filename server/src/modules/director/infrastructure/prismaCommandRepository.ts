import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../../db/prisma";
import {
  applyEvent,
  initialControl,
  VersionConflictError,
  type RunEvent,
} from "../domain/control";
import type { RunContract, RunControl, RunPause } from "../domain";
import type {
  CommandHandoffInput,
  CommandOpenRunInput,
  CommandRepository,
  CommandTransitionInput,
  DirectorCommandRecord,
} from "../application/ports";
import {commitGateResolution, type ArtifactEditReader} from "./commands/gateResolution";
import {assertFailedGenerationRecovery, commitExplicitResume, type BusinessResume} from "./commands/resumeRun";
import {ActiveRunConflictError, InvalidDirectorCommandError, assertCommandReplay} from "../application/commandService";
import {findActiveRunIdForEpoch, readContractExecutionEpoch, retireStaleEpochActiveRuns} from "./execution/runEpoch";
import type {RunWriteBoundary} from "./execution/runWriteBoundary";
import type {RunOpenBoundary} from "./prismaRunRepository";

function parseJson<T>(value: string | null): T | null {
  return value ? JSON.parse(value) as T : null;
}

function controlFromRow(row: {
  version: number;
  status: string;
  pauseJson: string | null;
  gateJson: string | null;
  cursorStepId: string | null;
  failureReason: string | null;
}): RunControl {
  return {
    version: row.version,
    status: row.status as RunControl["status"],
    pause: parseJson<RunPause>(row.pauseJson),
    gate: parseJson<RunControl["gate"]>(row.gateJson),
    cursorStepId: row.cursorStepId,
    failureReason: row.failureReason,
  };
}

function controlUpdate(control: RunControl): Prisma.DirectorNextRunControlUpdateInput {
  return {
    version: control.version,
    status: control.status,
    pauseJson: control.pause ? JSON.stringify(control.pause) : null,
    gateJson: control.gate ? JSON.stringify(control.gate) : null,
    cursorStepId: control.cursorStepId,
    failureReason: control.failureReason,
  };
}

function controlCreate(runId: string, novelId: string, control: RunControl): Prisma.DirectorNextRunControlUncheckedCreateInput {
  return {
    runId,
    novelId,
    version: control.version,
    status: control.status,
    pauseJson: control.pause ? JSON.stringify(control.pause) : null,
    gateJson: control.gate ? JSON.stringify(control.gate) : null,
    cursorStepId: control.cursorStepId,
    failureReason: control.failureReason,
  };
}

function commandResult(runId: string, control: RunControl, commandId: string): { runId: string; controlVersion: number; commandId: string } {
  return { runId, controlVersion: control.version, commandId };
}

function fromRow(row: {
  id: string;
  idempotencyKey: string;
  runId: string;
  type: string;
  payloadJson: string;
  resultJson: string | null;
}): DirectorCommandRecord {
  return {
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    runId: row.runId,
    type: row.type as DirectorCommandRecord["type"],
    payload: JSON.parse(row.payloadJson) as unknown,
    result: row.resultJson ? JSON.parse(row.resultJson) as unknown : null,
  };
}

async function createQueuedRun(tx:Prisma.TransactionClient, input:Pick<CommandOpenRunInput,"contract"|"initialArtifacts">) {
  await tx.directorNextRun.create({
    data: {
      id: input.contract.runId,
      novelId: input.contract.novelId,
      driver: input.contract.driver,
      planVersion: input.contract.planVersion,
      contractJson: JSON.stringify(input.contract),
    },
  });
  const control = initialControl();
  await tx.directorNextRunControl.create({ data: controlCreate(input.contract.runId, input.contract.novelId, control) });
  for (const artifact of input.initialArtifacts ?? []) {
    const latest = await tx.directorNextArtifact.findFirst({where: {novelId: input.contract.novelId, type: artifact.type, scope: artifact.scope}, orderBy: {version: "desc"}, select: {version: true}});
    const version = (latest?.version ?? 0) + 1;
    await tx.directorNextArtifact.create({data: {...artifact, id: `${input.contract.novelId}:${artifact.type}:${artifact.scope}:${version}`,
      novelId: input.contract.novelId, version, producedByRunId: input.contract.runId}});
  }
  return control;
}

export class PrismaCommandRepository implements CommandRepository {
  constructor(private readonly db: PrismaClient = prisma, private readonly options: {readEditedArtifact?: ArtifactEditReader; resumeBusiness?: BusinessResume; cancelBusiness?: BusinessResume;
    beforeOpen?: RunOpenBoundary;
    assertWritable?: RunWriteBoundary;
    beforeRetry?: (contract: RunContract, tx: Prisma.TransactionClient) => Promise<void>} = {}) {}

  async find(idempotencyKey: string): Promise<DirectorCommandRecord | null> {
    const row = await this.db.directorNextCommand.findUnique({ where: { idempotencyKey } });
    return row ? fromRow(row) : null;
  }

  async openRun(input: CommandOpenRunInput): Promise<{ runId: string; control: RunControl; commandId: string; replayed: boolean }> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.directorNextCommand.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) {
        const controlRow = await tx.directorNextRunControl.findUnique({ where: { runId: existing.runId } });
        if (!controlRow) throw new Error(`director command run not found: ${existing.runId}`);
        return { runId: existing.runId, control: controlFromRow(controlRow), commandId: existing.id, replayed: true };
      }
      const directorEpoch = this.options.beforeOpen
        ? await this.options.beforeOpen(input.contract.novelId, tx, input.contract)
        : (await tx.novel.findUnique({ where: { id: input.contract.novelId }, select: { directorEpoch: true } }))?.directorEpoch ?? 0;
      await this.options.assertWritable?.(input.contract.novelId, tx);
      await retireStaleEpochActiveRuns(tx, input.contract.novelId, directorEpoch);
      const activeRunId = await findActiveRunIdForEpoch(tx, input.contract.novelId, directorEpoch);
      if (activeRunId) throw new ActiveRunConflictError(activeRunId);
      const stampedContract = this.options.beforeOpen || directorEpoch > 0
        ? { ...input.contract, executionEpoch: directorEpoch }
        : input.contract;
      const control = await createQueuedRun(tx, { ...input, contract: stampedContract });
      const result = commandResult(input.runId, control, input.id);
      await tx.directorNextCommand.create({
        data: {
          id: input.id,
          idempotencyKey: input.idempotencyKey,
          runId: input.runId,
          type: input.type,
          payloadJson: JSON.stringify(input.payload ?? null),
          resultJson: JSON.stringify(result),
        },
      });
      return { runId: input.runId, control, commandId: input.id, replayed: false };
    });
  }

  async transition(input: CommandTransitionInput): Promise<{ runId: string; control: RunControl; commandId: string; replayed: boolean }> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.directorNextCommand.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) {
        assertCommandReplay(JSON.parse(existing.payloadJson), input.payload);
        return this.replay(tx, existing);
      }
      const row = await tx.directorNextRunControl.findUnique({ where: { runId: input.runId } });
      if (!row) throw new Error(`director next run control not found: ${input.runId}`);
      const current = controlFromRow(row);
      if (input.event.type === "retry_start") {
        if (!input.retryAt || (row.leaseOwner && (!row.leaseExpiresAt || row.leaseExpiresAt >= input.retryAt))) {
          throw Object.assign(new Error("本次创作仍由后台执行，请等待当前执行结束后重试。"), {statusCode: 409});
        }
        const run = await tx.directorNextRun.findUniqueOrThrow({where: {id: input.runId}, select: {contractJson: true}});
        await this.options.beforeRetry?.(JSON.parse(run.contractJson) as RunContract, tx);
      }
      let next = applyEvent(current, input.event, input.expectedVersion);
      if (input.successor) {
        const successor = input.successor.contract;
        if (input.event.type !== "resolve_gate" || !input.gateResolution?.proseReview?.nextRange || successor.novelId !== row.novelId ||
          !this.options.beforeOpen || await this.options.beforeOpen(row.novelId, tx, successor) !== successor.executionEpoch) {
          throw new InvalidDirectorCommandError("续写授权有变化，请重新核对下一批。");
        }
        const successorEpoch = successor.executionEpoch ?? 0;
        await retireStaleEpochActiveRuns(tx, row.novelId, successorEpoch);
        const otherRunId = await findActiveRunIdForEpoch(tx, row.novelId, successorEpoch, input.runId);
        if (otherRunId) throw new ActiveRunConflictError(otherRunId);
        next = applyEvent(next,{type:"complete"});
      }
      if (input.event.type === "cancel" && this.options.cancelBusiness) {
        const run = await tx.directorNextRun.findUniqueOrThrow({where: {id: input.runId}, select: {contractJson: true}});
        await this.options.cancelBusiness(JSON.parse(run.contractJson) as RunContract, tx);
      }
      if (input.event.type === "resume" || input.event.type === "recover_failed_step") {
        if (input.event.type === "recover_failed_step") {
          await assertFailedGenerationRecovery(tx, input.runId, current);
          if (!this.options.resumeBusiness) throw new InvalidDirectorCommandError("本次失败没有可恢复的生成步骤。");
        }
        const run = await tx.directorNextRun.findUniqueOrThrow({where: {id: input.runId}, select: {contractJson: true}});
        await commitExplicitResume(tx, JSON.parse(run.contractJson) as RunContract, input.id, this.options.resumeBusiness, input.chapterBudget, input.resolveUnknownClaims);
        // Business recovery locks the novel before a terminal run becomes active again.
        if (input.event.type === "recover_failed_step") {
          const runEpoch = readContractExecutionEpoch(run.contractJson);
          if (runEpoch >= 0) await retireStaleEpochActiveRuns(tx, row.novelId, runEpoch);
          const activeRunId = await findActiveRunIdForEpoch(tx, row.novelId, runEpoch >= 0 ? runEpoch : undefined, input.runId);
          if (activeRunId) throw new ActiveRunConflictError(activeRunId);
        }
      }
      let approvedChapterFingerprint: string | undefined;
      if (input.gateResolution) {
        const run = await tx.directorNextRun.findUniqueOrThrow({where: {id: input.runId}, select: {contractJson: true}});
        approvedChapterFingerprint = await commitGateResolution(tx, {runId: input.runId, contract: JSON.parse(run.contractJson) as RunContract, control: current, resolution: input.gateResolution}, this.options.readEditedArtifact);
      }
      const updated = await tx.directorNextRunControl.updateMany({
        where: { runId: input.runId, version: input.expectedVersion,
          ...(input.event.type === "retry_start" ? {status: "queued", OR: [{leaseOwner: null}, {leaseExpiresAt: {lt: input.retryAt!}}]} : {}) },
        data: {...controlUpdate(next), ...(input.event.type === "retry_start" ? {leaseOwner: null, leaseExpiresAt: null} : {})},
      });
      if (updated.count !== 1) throw new VersionConflictError(input.expectedVersion, current.version);
      if (input.successor) await createQueuedRun(tx,input.successor);
      if (input.gateResolution?.decision === "regenerate") {
        const latest = await tx.directorNextEvent.findFirst({where: {runId: input.runId}, orderBy: {seq: "desc"}, select: {seq: true}});
        const seq = (latest?.seq ?? 0) + 1;
        await tx.directorNextEvent.create({data: {id: `${input.runId}:${seq}`, runId: input.runId, seq, type: "gate_regeneration_requested",
          payloadJson: JSON.stringify({commandId: input.id, scope: input.gateResolution.scope, artifactTypes: input.gateResolution.artifacts.map(artifact => artifact.type), guidance: input.gateResolution.guidance})}});
      }
      const result = {...commandResult(input.runId, next, input.id), ...(input.successor ? {nextRunId:input.successor.contract.runId} : {}), ...(approvedChapterFingerprint ? {approvedChapterFingerprint} : {})};
      await tx.directorNextCommand.create({
        data: {
          id: input.id,
          idempotencyKey: input.idempotencyKey,
          runId: input.runId,
          type: input.type,
          payloadJson: JSON.stringify(input.payload ?? null),
          resultJson: JSON.stringify(result),
        },
      });
      return { runId: input.runId, control: next, commandId: input.id, replayed: false };
    }, input.successor ? {isolationLevel:"Serializable"} : undefined);
  }

  async handoff(input: CommandHandoffInput): Promise<{ runId: string; control: RunControl; commandId: string; replayed: boolean }> {
    return this.db.$transaction(async (tx) => {
      const existing = await tx.directorNextCommand.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) return this.replay(tx, existing);
      const oldRow = await tx.directorNextRunControl.findUnique({ where: { runId: input.oldRunId } });
      if (!oldRow) throw new Error(`director next run control not found: ${input.oldRunId}`);
      const oldControl = controlFromRow(oldRow);
      if (oldControl.cursorStepId) throw new Error("当前阶段尚未保存，不能切换方式。");
      const batch = await tx.directorNextEvent.findFirst({where: {runId: input.oldRunId, type: "chapter_batch_job"}, orderBy: {seq: "desc"}});
      if (batch) {
        const binding = JSON.parse(batch.payloadJson) as {jobId?: string};
        const job = binding.jobId ? await tx.generationJob.findUnique({where: {id: binding.jobId}, select: {status: true, pendingManualRecovery: true}}) : null;
        if (!job || job.status !== "succeeded" || job.pendingManualRecovery) throw new Error("请先处理并保存当前正文批次，再切换创作方式。");
      }
      const cancelled = applyEvent(oldControl, { type: "cancel" }, input.oldExpectedVersion);
      const updated = await tx.directorNextRunControl.updateMany({
        where: { runId: input.oldRunId, version: input.oldExpectedVersion },
        data: controlUpdate(cancelled),
      });
      if (updated.count !== 1) throw new VersionConflictError(input.oldExpectedVersion, oldControl.version);
      await tx.directorNextRun.create({
        data: {
          id: input.newContract.runId,
          novelId: input.newContract.novelId,
          driver: input.newContract.driver,
          planVersion: input.newContract.planVersion,
          contractJson: JSON.stringify(input.newContract),
        },
      });
      const next = initialControl();
      await tx.directorNextRunControl.create({ data: controlCreate(input.newRunId, input.newContract.novelId, next) });
      if (oldControl.status === "paused" && oldControl.pause) {
        const signal = await tx.directorNextEvent.findFirst({where: {runId: input.oldRunId, type: "stop_signal"}, orderBy: {seq: "desc"}});
        const payloadJson = signal?.payloadJson ?? JSON.stringify({...oldControl.pause, action: oldControl.pause.kind === "replan" ? "stop_for_replan" : "pause_for_manual", source: "runtime"});
        await tx.directorNextEvent.create({data: {id: `${input.newRunId}:1`, runId: input.newRunId, seq: 1, type: "stop_signal", payloadJson}});
      }
      const result = commandResult(input.newRunId, next, input.id);
      await tx.directorNextCommand.create({
        data: {
          id: input.id,
          idempotencyKey: input.idempotencyKey,
          runId: input.newRunId,
          type: input.type,
          payloadJson: JSON.stringify(input.payload ?? null),
          resultJson: JSON.stringify(result),
        },
      });
      return { runId: input.newRunId, control: next, commandId: input.id, replayed: false };
    });
  }

  private async replay(tx: Prisma.TransactionClient, row: {
    id: string;
    runId: string;
  }): Promise<{ runId: string; control: RunControl; commandId: string; replayed: boolean }> {
    const controlRow = await tx.directorNextRunControl.findUnique({ where: { runId: row.runId } });
    if (!controlRow) throw new Error(`director command run not found: ${row.runId}`);
    return { runId: row.runId, control: controlFromRow(controlRow), commandId: row.id, replayed: true };
  }
}
