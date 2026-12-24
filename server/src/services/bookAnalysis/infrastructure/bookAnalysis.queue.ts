import type { AnalysisTask } from "../shared/bookAnalysis.types";

function toTaskKey(task: AnalysisTask): string {
  return task.kind === "full" ? `${task.analysisId}:full` : `${task.analysisId}:section:${task.sectionKey}`;
}

interface BookAnalysisTaskQueueOptions {
  getMaxConcurrentTasks: () => number;
  onRunTask: (task: AnalysisTask) => Promise<void>;
}

export interface BookAnalysisTaskEnqueueOptions {
  /**
   * Authoritative command/recovery enqueue: replaces any older queued task for the same
   * analysis and retains one pending slot even while an older run is still unwinding in
   * `activeTasksByAnalysisId`. Once the active run exits, the queued task runs once.
   */
  replaceActive?: boolean;
}

export class BookAnalysisTaskQueue {
  private readonly taskQueue: AnalysisTask[] = [];
  private readonly queuedTaskKeys = new Set<string>();
  private readonly activeTasksByAnalysisId = new Map<string, AnalysisTask>();
  private activeWorkerCount = 0;

  constructor(private readonly options: BookAnalysisTaskQueueOptions) {}

  enqueue(task: AnalysisTask, options: BookAnalysisTaskEnqueueOptions = {}): void {
    const replaceActive = Boolean(options.replaceActive);
    const taskKey = toTaskKey(task);

    if (replaceActive) {
      const existingSameTask = this.taskQueue.find((queued) => queued.analysisId === task.analysisId);
      if (
        existingSameTask
        && toTaskKey(existingSameTask) === taskKey
        && (existingSameTask.queuedRunAt?.getTime() ?? null) === (task.queuedRunAt?.getTime() ?? null)
      ) {
        return;
      }
      // A newer authoritative command/recovery supersedes any older pending queued work for this analysis.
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

  removeAnalysisTasks(analysisId: string): void {
    const retained = this.taskQueue.filter((task) => task.analysisId !== analysisId);
    this.taskQueue.length = 0;
    this.taskQueue.push(...retained);
    this.rebuildQueuedTaskKeys();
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
