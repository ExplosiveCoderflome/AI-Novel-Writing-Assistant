import type { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { ORPHANED_TURN_REPLY_TEXT, type AgentTurnInput } from "@ai-novel/shared/types/agentConversation/turn";
import { AppError } from "../../middleware/errorHandler";
import { agentReplyLive } from "./AgentReplyLive";

type Start = AgentTurnInput & { scopeKey: string; contextVersion: string };
const running = "running";
const DEFAULT_MULTI_INSTANCE_STALE_MS = 15 * 60_000;
const HEARTBEAT_PREFIX = "agentConversation.activeTurns.";
const instanceKey = HEARTBEAT_PREFIX + randomUUID();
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

  /** Only ephemeral request IDs are shared. Never persist messages or model output here. */
  static async recoverOrphanedRunningTurns(
    db: PrismaClient,
    options?: { staleBefore?: Date; multiInstance?: boolean; now?: Date },
  ): Promise<number> {
    const multiInstance = options?.multiInstance ?? (process.env.AI_NOVEL_MULTI_INSTANCE === "true");
    const now = options?.now ?? new Date();
    const expired = new Date(now.getTime() - DEFAULT_MULTI_INSTANCE_STALE_MS);
    const cutoff = options?.staleBefore ?? (multiInstance ? expired : now);
    const activeIds = new Set(activeTurnControllers.keys());
    return db.$transaction(async (tx) => {
      if (multiInstance) {
        if (activeIds.size) {
          const value = JSON.stringify([...activeIds]);
          await tx.appSetting.upsert({
            where: { key: instanceKey },
            create: { key: instanceKey, value, updatedAt: now },
            update: { value, updatedAt: now },
          });
        }
        const peers = await tx.appSetting.findMany({
          where: { key: { startsWith: HEARTBEAT_PREFIX, not: instanceKey }, updatedAt: { gt: expired } },
          select: { value: true },
        });
        for (const peer of peers) {
          const ids: unknown = JSON.parse(peer.value);
          if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) {
            throw new Error("Invalid agent conversation heartbeat");
          }
          for (const id of ids) activeIds.add(id);
        }
        await tx.appSetting.deleteMany({
          where: { key: { startsWith: HEARTBEAT_PREFIX }, updatedAt: { lte: expired } },
        });
      }
      const result = await tx.agentConversationTurn.updateMany({
        where: {
          status: running,
          createdAt: { lte: cutoff },
          ...(activeIds.size ? { id: { notIn: [...activeIds] } } : {}),
        },
        data: { status: "interrupted", activeSlot: null, replyText: ORPHANED_TURN_REPLY_TEXT },
      });
      return result.count;
    });
  }

  static startRecoveryTimer(db: PrismaClient) {
    if (process.env.AI_NOVEL_MULTI_INSTANCE !== "true") return;
    let pending: Promise<void> | undefined;
    const timer = setInterval(() => {
      if (pending) return;
      pending = this.recoverOrphanedRunningTurns(db, { multiInstance: true })
        .then(() => undefined)
        .catch(error => console.warn("[agent-conversation] recovery failed", error))
        .finally(() => { pending = undefined; });
    }, 30_000);
    timer.unref();
    return async () => {
      clearInterval(timer);
      await pending;
    };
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
