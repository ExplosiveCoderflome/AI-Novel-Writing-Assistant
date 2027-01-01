import type { Prisma, PrismaClient } from "@prisma/client";
import type { AgentTurnInput } from "@ai-novel/shared/types/agentConversation/turn";
import { AppError } from "../../middleware/errorHandler";
import { agentReplyLive } from "./AgentReplyLive";

type Start = AgentTurnInput & { scopeKey: string; contextVersion: string };
const running = "running";
const DEFAULT_MULTI_INSTANCE_STALE_MS = 15 * 60_000;
const ORPHANED_TURN_REPLY_TEXT = "服务已重启，本轮生成已中断，请重新发送或重试。";
const activeTurnControllers = new Map<string, AbortController>();

function createTurnAbortError(reason?: string): Error {
  const error = new Error(reason?.trim() || "本轮生成已停止。");
  error.name = "AbortError";
  return error;
}

export function registerActiveAgentTurn(turnId: string): { signal: AbortSignal; dispose: () => void } {
  const existing = activeTurnControllers.get(turnId);
  if (existing) {
    existing.abort(createTurnAbortError("Replaced by a newer turn controller."));
  }
  const controller = new AbortController();
  activeTurnControllers.set(turnId, controller);
  return {
    signal: controller.signal,
    dispose: () => {
      if (activeTurnControllers.get(turnId) === controller) {
        activeTurnControllers.delete(turnId);
      }
    },
  };
}

export function abortActiveAgentTurn(turnId: string, reason?: string): boolean {
  const controller = activeTurnControllers.get(turnId);
  if (!controller) {
    return false;
  }
  activeTurnControllers.delete(turnId);
  if (!controller.signal.aborted) {
    controller.abort(createTurnAbortError(reason));
  }
  return true;
}

export { agentReplyLive };
export { streamAgentReply } from "./http/streamReply";
export { recentAgentDiscussion } from "./discussionHistory";

export class AgentConversationStore {
  constructor(private readonly db: PrismaClient) {}

  history(scopeKey: string) {
    return this.db.agentConversationTurn.findMany({ where: { scopeKey }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  }

  async start(input: Start) {
    const { scopeKey, requestId: id, requestText, contextVersion } = input;
    const parentResultId = input.parentResultId ?? null;
    try {
      const turn = await this.db.agentConversationTurn.create({ data: {
        id, scopeKey, requestText, contextVersion, parentResultId, activeSlot: running, status: running,
      } });
      return { turn, created: true };
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      const turn = await this.db.agentConversationTurn.findUnique({ where: { id } });
      if (turn?.scopeKey === scopeKey && turn.contextVersion === contextVersion && turn.requestText === requestText && turn.parentResultId === parentResultId) {
        return { turn, created: false };
      }
      throw new AppError("请刷新对话，查看正在处理的这一轮。", 409, { uiMessage: { key: "serviceErrors:refreshTheConversationToSeeTheTurnInProgress" } });
    }
  }

  /** Persist before dispatch. A replay returns the original receipt without a second model call. */
  async startReply(input: Start, answer: (signal: AbortSignal) => Promise<void>, failureMessage: (error: unknown) => string) {
    const { turn, created } = await this.start(input);
    if (created) {
      const activeTurn = registerActiveAgentTurn(turn.id);
      agentReplyLive.begin(turn.id);
      void answer(activeTurn.signal)
        .catch(error => {
          if (activeTurn.signal.aborted) return;
          return this.stop(input.scopeKey, turn.id, "failed", failureMessage(error));
        })
        .catch(error => console.error("[agent-conversation] failed to close turn", turn.id, error))
        .finally(() => {
          activeTurn.dispose();
          agentReplyLive.end(turn.id);
        });
    }
    return { turnId: turn.id };
  }

  /** Publish the message and its domain result in the same transaction. */
  static async complete(tx: Prisma.TransactionClient, scopeKey: string, id: string, resultId: string | null, replyText: string, resultPayloadJson?: string) {
    const changed = await tx.agentConversationTurn.updateMany({ where: { id, scopeKey, status: running },
      data: { status: "completed", activeSlot: null, resultId, replyText, resultPayloadJson } });
    if (!changed.count) throw new AppError("本轮讨论已结束，请查看对话记录。", 409, { uiMessage: { key: "serviceErrors:thisTurnHasEndedCheckTheConversationHistory" } });
  }

  /**
   * Recover stale `running` turns left behind by a prior server crash/restart (#553).
   * In multi-instance deployments (`AI_NOVEL_MULTI_INSTANCE=true`), only turns older than
   * `staleMs` are recovered so active turns on peer instances remain untouched.
   */
  static async recoverOrphanedRunningTurns(
    db: PrismaClient,
    options?: { staleBefore?: Date; multiInstance?: boolean },
  ): Promise<number> {
    const multiInstance = options?.multiInstance ?? (process.env.AI_NOVEL_MULTI_INSTANCE === "true");
    const cutoff = options?.staleBefore
      ?? (multiInstance ? new Date(Date.now() - DEFAULT_MULTI_INSTANCE_STALE_MS) : new Date());
    const activeIds = Array.from(activeTurnControllers.keys());
    const result = await db.agentConversationTurn.updateMany({
      where: {
        status: running,
        createdAt: { lte: cutoff },
        ...(activeIds.length > 0 ? { id: { notIn: activeIds } } : {}),
      },
      data: {
        status: "interrupted",
        activeSlot: null,
        replyText: ORPHANED_TURN_REPLY_TEXT,
      },
    });
    return result.count;
  }

  async stop(scopeKey: string, id: string, status: "failed" | "interrupted", replyText: string) {
    const changed = await this.db.agentConversationTurn.updateMany({ where: { scopeKey, id, status: running },
      data: { status, activeSlot: null, replyText } });
    if (!changed.count && status === "interrupted") throw new AppError("本轮状态已改变，请刷新对话。", 409, { uiMessage: { key: "serviceErrors:thisTurnChangedRefreshTheConversation" } });
    if (changed.count) {
      abortActiveAgentTurn(id, replyText);
    }
  }
}
