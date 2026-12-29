import { randomBytes } from "node:crypto";
import {
  DEFAULT_ASSISTANT_SESSION_ID,
  type AssistantKind,
} from "@ai-novel/shared/types/assistantEnhancements";
import { AppError } from "../../middleware/errorHandler";

export const ASSISTANT_SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{1,120}$/;

export function normalizeSessionId(sessionId?: string | null): string {
  const trimmed = sessionId?.trim();
  if (!trimmed) return DEFAULT_ASSISTANT_SESSION_ID;
  if (!ASSISTANT_SESSION_ID_REGEX.test(trimmed)) {
    throw new AppError("会话标识格式无效。", 400, {
      uiMessage: { key: "serviceErrors:assistantSessionIdInvalid" },
    });
  }
  return trimmed;
}

export function generateAssistantSessionId(kind: AssistantKind): string {
  const prefix = kind === "book_opening" ? "open" : kind === "book_edit" ? "edit" : "outline";
  return `${prefix}_${randomBytes(10).toString("hex")}`;
}

export function buildAssistantScopeKey(
  kind: AssistantKind,
  resourceId: string,
  sessionId?: string | null,
): string {
  const normalized = normalizeSessionId(sessionId);
  if (kind === "book_opening") {
    return JSON.stringify(["director-book-opening", normalized]);
  }
  if (kind === "book_edit") {
    return normalized === DEFAULT_ASSISTANT_SESSION_ID
      ? JSON.stringify(["director-book-edit", resourceId])
      : JSON.stringify(["director-book-edit", resourceId, normalized]);
  }
  return normalized === DEFAULT_ASSISTANT_SESSION_ID
    ? JSON.stringify(["outline-workbench", resourceId])
    : JSON.stringify(["outline-workbench", resourceId, normalized]);
}

export function buildAssistantScopePrefix(kind: AssistantKind, resourceId?: string): string {
  if (kind === "book_opening") {
    return '["director-book-opening",';
  }
  if (kind === "book_edit") {
    return resourceId
      ? `["director-book-edit",${JSON.stringify(resourceId)}`
      : '["director-book-edit",';
  }
  return resourceId
    ? `["outline-workbench",${JSON.stringify(resourceId)}`
    : '["outline-workbench",';
}

export interface ParsedAssistantScopeKey {
  assistantKind: AssistantKind;
  resourceId: string;
  sessionId: string;
}

export function parseAssistantScopeKey(scopeKey: string): ParsedAssistantScopeKey | null {
  try {
    const parsed = JSON.parse(scopeKey) as unknown;
    if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 3) return null;
    const head = parsed[0];
    if (head === "director-book-opening" && parsed.length === 2 && typeof parsed[1] === "string" && parsed[1].trim()) {
      return {
        assistantKind: "book_opening",
        resourceId: "global",
        sessionId: parsed[1].trim(),
      };
    }
    if (head === "director-book-edit" && typeof parsed[1] === "string" && parsed[1].trim()) {
      const sid = parsed.length === 3 && typeof parsed[2] === "string" && parsed[2].trim()
        ? parsed[2].trim()
        : DEFAULT_ASSISTANT_SESSION_ID;
      if (parsed.length === 3 && sid === DEFAULT_ASSISTANT_SESSION_ID) return null;
      return {
        assistantKind: "book_edit",
        resourceId: parsed[1].trim(),
        sessionId: sid,
      };
    }
    if (head === "outline-workbench" && typeof parsed[1] === "string" && parsed[1].trim()) {
      const sid = parsed.length === 3 && typeof parsed[2] === "string" && parsed[2].trim()
        ? parsed[2].trim()
        : DEFAULT_ASSISTANT_SESSION_ID;
      if (parsed.length === 3 && sid === DEFAULT_ASSISTANT_SESSION_ID) return null;
      return {
        assistantKind: "outline_workbench",
        resourceId: parsed[1].trim(),
        sessionId: sid,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export const ASSISTANT_SESSION_META_PREFIX = "assistant.session.meta:";
export const ASSISTANT_TURN_ATTACHMENTS_PREFIX = "assistant.turn.attachments:";
export const ASSISTANT_DELETED_OUTLINE_PROPOSALS_PREFIX = "assistant.outline.deleted_proposals:";
export const ASSISTANT_RETENTION_POLICY_KEY = "assistant.session.retention";

export function deletedOutlineProposalsKey(projectId: string): string {
  return `${ASSISTANT_DELETED_OUTLINE_PROPOSALS_PREFIX}${projectId}`;
}

export function sessionMetaKey(scopeKey: string): string {
  return `${ASSISTANT_SESSION_META_PREFIX}${scopeKey}`;
}

export function turnAttachmentsKey(turnId: string): string {
  return `${ASSISTANT_TURN_ATTACHMENTS_PREFIX}${turnId}`;
}

export function parseScopeKeyFromMetaKey(key: string): string | null {
  if (!key.startsWith(ASSISTANT_SESSION_META_PREFIX)) return null;
  return key.slice(ASSISTANT_SESSION_META_PREFIX.length) || null;
}

export function matchesScopePrefix(scopeKey: string, kind: AssistantKind, resourceId?: string): boolean {
  const parsed = parseAssistantScopeKey(scopeKey);
  if (!parsed || parsed.assistantKind !== kind) return false;
  if (kind === "book_opening") return true;
  if (!resourceId) return true;
  return parsed.resourceId === resourceId;
}
