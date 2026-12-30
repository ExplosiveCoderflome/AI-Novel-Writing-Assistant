import { i18n, type UiLocale } from "../../../i18n/index.ts";
import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { Selection, WorkspaceBook } from "./model";

export interface WorkspaceFocusContext {
  label: string;
  context: string;
  kind?: Selection["kind"] | "character_drawer";
  chapterId?: string;
  chapterOrder?: number;
  chapterTitle?: string;
  hasProse?: boolean;
  /** Compact single-line preview for UI badge display. */
  selectedText?: string | null;
  /** Exact untruncated selection quote (capped at 2000 chars) for precise prose anchoring & prompts. */
  selectedTextRaw?: string | null;
  /** Zero-based occurrence index of selectedTextRaw within chapter prose. */
  selectedQuoteOccurrenceIndex?: number;
}

export function normalizeFocusSelectedText(
  text: string | null | undefined,
  maxLength = 240,
): string | null {
  if (typeof text !== "string") return null;
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function withFocusSelection(
  focus: WorkspaceFocusContext | null,
  selectedText: string | null | undefined,
  occurrenceIndex?: number,
): WorkspaceFocusContext | null {
  if (!focus) return null;
  const normalized = focus.kind === "chapter" && focus.hasProse
    ? normalizeFocusSelectedText(selectedText)
    : null;
  const rawQuote = focus.kind === "chapter" && focus.hasProse && typeof selectedText === "string"
    ? selectedText.trim().slice(0, 2000) || null
    : null;
  if (!normalized || !rawQuote) {
    if (!focus.selectedText && !focus.selectedTextRaw) return focus;
    return { ...focus, selectedText: null, selectedTextRaw: null, selectedQuoteOccurrenceIndex: undefined };
  }
  return {
    ...focus,
    selectedText: normalized,
    selectedTextRaw: rawQuote,
    selectedQuoteOccurrenceIndex: typeof occurrenceIndex === "number" && occurrenceIndex >= 0 ? occurrenceIndex : 0,
    context: `${focus.context} 作者当前选中了本章片段：「${rawQuote}」。`,
  };
}

export function describeWorkspaceFocus(
  selection: Selection,
  book: WorkspaceBook,
  activeCharacterId?: string | null,
  locale: UiLocale = "zh-CN",
): WorkspaceFocusContext | null {
  const t = i18n.getFixedT(locale, "directorNext");

  if (activeCharacterId) {
    const ch = book.materials.characters.find(item => item.id === activeCharacterId);
    if (ch) {
      return {
        label: t("focus.character", { name: ch.name }),
        context: `作者当前正在查看角色「${ch.name}」（characterId=${ch.id}${ch.role ? `，定位：${ch.role}` : ""}）。若作者说“他/她/这个角色”，默认指该角色。`,
        kind: "character_drawer",
      };
    }
  }

  if (selection.kind === "chapter") {
    const chapter = book.chapters.find(item => item.id === selection.id);
    if (!chapter) return null;
    const title = chapter.title?.trim();
    const proseReady = hasChapterProse(chapter);
    return {
      label: [t("focus.chapter", { order: chapter.order }), title].filter(Boolean).join(" · "),
      context: `作者当前正在阅读第 ${chapter.order} 章${title ? `《${title}》` : ""}（chapterId=${chapter.id}，${proseReady ? "已有正文，受保护不可静默覆盖" : "尚无正文"}）。`,
      kind: "chapter",
      chapterId: chapter.id,
      chapterOrder: chapter.order,
      chapterTitle: title || "",
      hasProse: proseReady,
    };
  }

  if (selection.kind === "character" || selection.kind === "character_resources") {
    const ch = book.materials.characters.find(item => item.id === selection.id);
    if (!ch) return null;
    return {
      label: selection.kind === "character_resources"
        ? t("focus.items", { name: ch.name })
        : t("focus.character", { name: ch.name }),
      context: `作者当前正在查看角色「${ch.name}」（characterId=${ch.id}）的${selection.kind === "character_resources" ? "持有道具与资源台账" : "角色档案"}。`,
      kind: selection.kind,
    };
  }

  if (selection.kind === "plan") {
    for (const volume of book.planning?.volumes ?? []) {
      const plan = volume.chapters.find(item => item.id === selection.id);
      if (plan) {
        const title = plan.title?.trim();
        return {
          label: [t("focus.plan", { order: plan.chapterOrder }), title].filter(Boolean).join(" · "),
          context: `作者当前正在查看第 ${plan.chapterOrder} 章大纲${title ? `《${title}》` : ""}（planId=${plan.id}，volumeId=${volume.id}）。`,
          kind: "plan",
        };
      }
    }
    return null;
  }

  if (selection.kind === "volume") {
    const volume = (book.planning?.volumes ?? book.materials.volumes).find(item => item.id === selection.id);
    if (!volume) return null;
    const order = "sortOrder" in volume ? volume.sortOrder : 1;
    return {
      label: t("focus.volume", { order, title: volume.title }),
      context: `作者当前正在查看第 ${order} 卷《${volume.title}》（volumeId=${volume.id}）的分卷规划。`,
      kind: "volume",
    };
  }

  if (selection.kind === "world" || selection.kind === "world_map") {
    return {
      label: t("focus.world"),
      context: "作者当前正在查看本书的世界观与势力设定。",
      kind: selection.kind,
    };
  }

  if (selection.kind === "book_overview") {
    return {
      label: t("focus.book"),
      context: "作者当前正在查看本书的作品基本信息、全书目标与全书发展路线。",
      kind: "book_overview",
    };
  }

  if (selection.kind === "story") {
    return {
      label: t("focus.story"),
      context: "作者当前正在查看本书的故事总规划与书级创作约定。",
      kind: "story",
    };
  }

  if (selection.kind === "foreshadowing") {
    return {
      label: t("focus.foreshadowing"),
      context: "作者当前正在查看本书的伏笔与回收台账（可用 payoff_ledger 调整）。",
      kind: "foreshadowing",
    };
  }

  if (selection.kind === "resources") {
    return {
      label: t("focus.resources"),
      context: "作者当前正在查看本书的关键道具与资源台账（可用 resource_ledger 调整）。",
      kind: "resources",
    };
  }

  if (selection.kind === "characters" || selection.kind === "character_graph" || selection.kind === "character_timeline") {
    return {
      label: t("focus.cast"),
      context: "作者当前正在查看本书的角色阵容与人物关系网。",
      kind: selection.kind,
    };
  }

  if (selection.kind === "volumes") {
    return {
      label: t("focus.volumes"),
      context: "作者当前正在查看本书的分卷与未写章节大纲规划。",
      kind: "volumes",
    };
  }

  if (selection.kind === "reader_studio") {
    return {
      label: t("readerStudio.focusLabel"),
      context: "作者当前正在查看本书的独立试读反馈、二稿精修建议、专项审查、剧情推演与本书创作偏好。",
      kind: "reader_studio",
    };
  }

  return null;
}
