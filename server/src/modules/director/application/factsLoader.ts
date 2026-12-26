import { FactIntegrityError, type ActionRejection, type FactsSnapshot, type RunContract, type RunControl, type StopSignal } from "../domain";
import {actionRejectionsSinceProgress} from "./runtime";
import type {VolumeChapterListProgress} from "@ai-novel/shared/types/volumePlanning";
import type {
  DirectorAdaptiveWindowSnapshot,
  DirectorCharacterAgencyDraftSnapshot,
  DirectorExperimentalTelemetryView,
} from "@ai-novel/shared/types/director/experimentalOptions";
import type { ArtifactLedger, EventLog, QualityDebtRepository, RunRepository } from "./ports";

export interface LoadedRunFacts {
  chapterListProgress?: VolumeChapterListProgress;
  executionFailure?: string;
  executionFailureCode?: string;
  actionRejection?: ActionRejection;
  experimentalTelemetry?: DirectorExperimentalTelemetryView;
  contract: RunContract;
  control: RunControl;
  facts: FactsSnapshot;
}

export class DirectorRunNotFoundError extends Error {
  constructor(readonly runId: string) {
    super(`director next run not found: ${runId}`);
    this.name = "DirectorRunNotFoundError";
  }
}

export class InvalidStopSignalError extends FactIntegrityError {
  constructor(readonly seq: number) {
    super(`invalid director stop signal event at seq ${seq}`);
    this.name = "InvalidStopSignalError";
  }
}

function parseStopSignal(payload: unknown, seq: number): StopSignal {
  const value = payload as Partial<StopSignal> | null;
  const kinds: readonly StopSignal["kind"][] = ["replan", "safety", "data_integrity", "no_usable_content", "manual_recovery"];
  const actions: readonly NonNullable<StopSignal["action"]>[] = ["stop_for_replan", "pause_for_manual", "fail_task"];
  if (!value || typeof value !== "object"
    || !kinds.includes(value.kind as StopSignal["kind"])
    || typeof value.reason !== "string" || !value.reason.trim()
    || (value.action !== undefined && !actions.includes(value.action))
    || (value.source !== undefined && value.source !== "quality" && value.source !== "runtime" && value.source !== "retry_policy")) {
    throw new InvalidStopSignalError(seq);
  }
  return { kind: value.kind as StopSignal["kind"], reason: value.reason, ...(value.action ? { action: value.action } : {}), ...(value.source ? {source: value.source} : {}) };
}

function readStopSignal(events: Awaited<ReturnType<EventLog["list"]>>): StopSignal | null {
  let current: { seq: number; signal: StopSignal } | null = null;
  for (const event of events) {
    if (event.type === "stop_signal") {
      current = { seq: event.seq, signal: parseStopSignal(event.payload, event.seq) };
    } else if (event.type === "stop_signal_cleared") {
      const payload = event.payload as { signalSeq?: unknown; commandId?: unknown } | null;
      if (!payload || typeof payload !== "object"
        || typeof payload.signalSeq !== "number" || !Number.isSafeInteger(payload.signalSeq) || payload.signalSeq < 1
        || typeof payload.commandId !== "string" || !payload.commandId.trim()) {
        throw new InvalidStopSignalError(event.seq);
      }
      if (current?.seq === payload.signalSeq) {
        current = null;
      }
    }
  }
  return current?.signal ?? null;
}

function savedPause(control: RunControl): StopSignal | null {
  if (control.status !== "paused" || !control.pause) {
    return null;
  }
  return {
    kind: control.pause.kind === "manual_recovery" ? "manual_recovery" : control.pause.kind,
    reason: control.pause.reason,
    action: control.pause.kind === "replan" ? "stop_for_replan" : "pause_for_manual",
  };
}

export interface FactsLoaderDeps {
  runRepository: Pick<RunRepository, "getContract" | "getControl">;
  artifactLedger: Pick<ArtifactLedger, "listByNovel">;
  qualityDebtRepository: Pick<QualityDebtRepository, "listByNovel">;
  eventLog: Pick<EventLog, "list">;
}

export class FactsLoader {
  constructor(private readonly deps: FactsLoaderDeps) {}

  async load(runId: string): Promise<LoadedRunFacts> {
    const [contract, control] = await Promise.all([
      this.deps.runRepository.getContract(runId),
      this.deps.runRepository.getControl(runId),
    ]);
    if (!contract || !control) {
      throw new DirectorRunNotFoundError(runId);
    }
    const [artifacts, debts, events] = await Promise.all([
      this.deps.artifactLedger.listByNovel(contract.novelId),
      this.deps.qualityDebtRepository.listByNovel(contract.novelId),
      this.deps.eventLog.list(runId),
    ]);
    const eventStop = readStopSignal(events);
    const chapterListEvent = events.filter(event => event.type === "chapter_list_progress").at(-1)?.payload as
      {controlVersion: number; progress: VolumeChapterListProgress} | undefined;
    const chapterListProgress = control.status === "running" && control.cursorStepId === "volume_chapter_list"
      && chapterListEvent?.controlVersion === control.version ? chapterListEvent.progress : undefined;
    const failure = events.filter(event => event.type === "execution_failure").at(-1)?.payload as {message?: unknown; code?: unknown} | undefined;
    const rejected = actionRejectionsSinceProgress(events).at(-1)?.payload as {code?: unknown; action?: {kind?: unknown; stepId?: unknown}} | undefined;
    const adaptiveWindowEvent = events.filter(event => event.type === "experimental_adaptive_window").at(-1)?.payload as DirectorAdaptiveWindowSnapshot | undefined;
    const agencyDraftEvents = events
      .filter(event => event.type === "experimental_character_agency_draft")
      .map(event => event.payload as DirectorCharacterAgencyDraftSnapshot)
      .filter(payload => Boolean(payload && typeof payload === "object" && payload.draftOnly === true));
    const experimentalTelemetry: DirectorExperimentalTelemetryView | undefined =
      adaptiveWindowEvent || agencyDraftEvents.length > 0
        ? {
          ...(adaptiveWindowEvent ? { adaptiveWindow: adaptiveWindowEvent } : {}),
          ...(agencyDraftEvents.length > 0 ? { characterAgencyDrafts: agencyDraftEvents } : {}),
        }
        : undefined;
    return {
      ...(chapterListProgress ? {chapterListProgress} : {}),
      ...(typeof failure?.message === "string" ? {executionFailure: failure.message} : {}),
      ...(typeof failure?.code === "string" ? {executionFailureCode: failure.code} : {}),
      ...(typeof rejected?.code === "string" ? {actionRejection: {code: rejected.code,
        ...(rejected.action?.kind === "run_step" && typeof rejected.action.stepId === "string" ? {stepId: rejected.action.stepId} : {})}} : {}),
      ...(experimentalTelemetry ? { experimentalTelemetry } : {}),
      contract,
      control,
      facts: { artifacts, debts, stopSignal: control.pause && eventStop?.reason === control.pause.reason && eventStop.kind === control.pause.kind ? eventStop : savedPause(control) ?? eventStop },
    };
  }
}
