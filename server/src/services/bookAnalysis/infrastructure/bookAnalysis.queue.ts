import type { AnalysisTask } from "../shared/bookAnalysis.types";

function toTaskKey(task: AnalysisTask): string {
  return task.kind === "full" ? `${task.analysisId}:full` : `${task.analysisId}:section:${task.sectionKey}`;
}

function getTaskGenerationMs(task: AnalysisTask): number | null {
  return task.queuedRunAt instanceof Date ? task.queuedRunAt.getTime() : null;
}

interface BookAnalysisTaskQueueOptions {
  getMaxConcurrentTasks: () => number;
  onRunTask: (task: AnalysisTask) => Promise<void>;
}

export interface BookAnalysisTaskEnqueueOptions {
  /**
   * Authoritative command/recovery enqueue: compares generation timestamps so a late stale
   * enqueue can never evict a newer queued task, while newer generations replace older
   * pending items and retain one pending slot even while an older run is still unwinding.
   */
  replaceActive?: boolean;
}

export interface BookAnalysisTaskRemoveOptions {
  /**
   * When set, only remove queued tasks whose `queuedRunAt` is absent or <= this timestamp,
   * preventing a stale cancel from removing a newer user-initiated task.
   */
  maxQueuedRunAt?: Date | null;
}

export class BookAnalysisTaskQueue {
  private static readonly MAX_TRACKED_GENERATIONS = 1000;
  private readonly taskQueue: AnalysisTask[] = [];
  private readonly queuedTaskKeys = new Set<string>();
  private readonly activeTasksByAnalysisId = new Map<string, AnalysisTask>();
  private readonly latestGenerationByAnalysisId = new Map<string, number>();
  private activeWorkerCount = 0;

  constructor(private readonly options: BookAnalysisTaskQueueOptions) {}

  enqueue(task: AnalysisTask, options: BookAnalysisTaskEnqueueOptions = {}): void {
    const replaceActive = Boolean(options.replaceActive);
    const taskKey = toTaskKey(task);

    if (replaceActive) {
      const incomingGen = getTaskGenerationMs(task);
      const highWater = this.latestGenerationByAnalysisId.get(task.analysisId);
      if (incomingGen !== null && highWater !== undefined && incomingGen < highWater) {
        return;
      }

      const existingSameAnalysis = this.taskQueue.find((queued) => queued.analysisId === task.analysisId);
      if (existingSameAnalysis) {
        const existingGen = getTaskGenerationMs(existingSameAnalysis);
        if (existingGen !== null) {
          if (incomingGen === null || incomingGen < existingGen) {
            return;
          }
          if (incomingGen === existingGen && toTaskKey(existingSameAnalysis) === taskKey) {
            return;
          }
        } else if (incomingGen === null && toTaskKey(existingSameAnalysis) === taskKey) {
          return;
        }
      }

      if (incomingGen !== null) {
        this.recordLatestGeneration(task.analysisId, incomingGen);
      }

      this.removeAnalysisTasks(task.analysisId);
      this.taskQueue.push(task);
      this.queuedTaskKeys.add(taskKey);
      this.schedule();
      return;
    }

    if (task.kind === "full") {
      this.removeQueuedSectionTasks(task.analysisId);
      if (this.hasQueuedOrActiveFullTask(task.analysisId)) {
        return;
      }
    } else if (this.hasQueuedOrActiveFullTask(task.analysisId)) {
      return;
    }

    if (this.queuedTaskKeys.has(taskKey)) {
      return;
    }

    this.taskQueue.push(task);
    this.queuedTaskKeys.add(taskKey);
    this.schedule();
  }

  removeAnalysisTasks(analysisId: string, options: BookAnalysisTaskRemoveOptions = {}): void {
    const maxMs = options.maxQueuedRunAt instanceof Date ? options.maxQueuedRunAt.getTime() : null;
    const retained = this.taskQueue.filter((task) => {
      if (task.analysisId !== analysisId) {
        return true;
      }
      if (maxMs === null) {
        return false;
      }
      const taskGen = getTaskGenerationMs(task);
      return taskGen !== null && taskGen > maxMs;
    });
    this.taskQueue.length = 0;
    this.taskQueue.push(...retained);
    this.rebuildQueuedTaskKeys();
  }

  private recordLatestGeneration(analysisId: string, generationMs: number): void {
    const existing = this.latestGenerationByAnalysisId.get(analysisId);
    const nextValue = existing === undefined ? generationMs : Math.max(existing, generationMs);
    this.latestGenerationByAnalysisId.delete(analysisId);
    this.latestGenerationByAnalysisId.set(analysisId, nextValue);
    while (this.latestGenerationByAnalysisId.size > BookAnalysisTaskQueue.MAX_TRACKED_GENERATIONS) {
      const oldestKey = this.latestGenerationByAnalysisId.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.latestGenerationByAnalysisId.delete(oldestKey);
    }
  }

  private hasQueuedFullTask(analysisId: string): boolean {
    return this.taskQueue.some((task) => task.analysisId === analysisId && task.kind === "full");
  }

  private hasQueuedOrActiveFullTask(analysisId: string): boolean {
    if (this.activeTasksByAnalysisId.get(analysisId)?.kind === "full") {
      return true;
    }
    return this.hasQueuedFullTask(analysisId);
  }

  private removeQueuedSectionTasks(analysisId: string): void {
    const retained = this.taskQueue.filter((task) => !(task.analysisId === analysisId && task.kind === "section"));
    this.taskQueue.length = 0;
    this.taskQueue.push(...retained);
    this.rebuildQueuedTaskKeys();
  }

  private rebuildQueuedTaskKeys(): void {
    this.queuedTaskKeys.clear();
    for (const task of this.taskQueue) {
      this.queuedTaskKeys.add(toTaskKey(task));
    }
  }

  private schedule(): void {
    while (this.activeWorkerCount < this.options.getMaxConcurrentTasks()) {
      const nextTask = this.takeNextRunnableTask();
      if (!nextTask) {
        return;
      }
      this.activeWorkerCount += 1;
      this.activeTasksByAnalysisId.set(nextTask.analysisId, nextTask);
      void this.options.onRunTask(nextTask).finally(() => {
        this.activeWorkerCount = Math.max(0, this.activeWorkerCount - 1);
        this.activeTasksByAnalysisId.delete(nextTask.analysisId);
        this.schedule();
      });
    }
  }

  private takeNextRunnableTask(): AnalysisTask | null {
    for (let index = 0; index < this.taskQueue.length; index += 1) {
      const task = this.taskQueue[index];
      if (this.activeTasksByAnalysisId.has(task.analysisId)) {
        continue;
      }
      this.taskQueue.splice(index, 1);
      this.queuedTaskKeys.delete(toTaskKey(task));
      return task;
    }
    return null;
  }
}
