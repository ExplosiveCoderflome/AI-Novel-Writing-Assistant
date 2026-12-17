import { hasChapterProse } from "@ai-novel/shared/types/director/workspaceStatus";
import type { Selection, WorkspaceBook } from "./model";

export interface WorkspaceFocusContext {
  label: string;
  context: string;
}

export function describeWorkspaceFocus(
  selection: Selection,
  book: WorkspaceBook,
  activeCharacterId?: string | null,
  locale: "zh-CN" | "en" = "zh-CN",
): WorkspaceFocusContext | null {
  const isEn = locale === "en";

  if (activeCharacterId) {
    const ch = book.materials.characters.find(item => item.id === activeCharacterId);
    if (ch) {
      return {
        label: isEn ? `Character · ${ch.name}` : `角色 · ${ch.name}`,
        context: `作者当前正在查看角色「${ch.name}」（characterId=${ch.id}${ch.role ? `，定位：${ch.role}` : ""}）。若作者说“他/她/这个角色”，默认指该角色。`,
      };
    }
  }

  if (selection.kind === "chapter") {
    const chapter = book.chapters.find(item => item.id === selection.id);
    if (!chapter) return null;
    const title = chapter.title?.trim() || (isEn ? `Chapter ${chapter.order}` : `第 ${chapter.order} 章`);
    return {
      label: isEn ? `Chapter ${chapter.order} · ${title}` : `第 ${chapter.order} 章 · ${title}`,
      context: `作者当前正在阅读第 ${chapter.order} 章《${title}》（chapterId=${chapter.id}，${hasChapterProse(chapter) ? "已有正文，受保护不可静默覆盖" : "尚无正文"}）。`,
    };
  }

  if (selection.kind === "character" || selection.kind === "character_resources") {
    const ch = book.materials.characters.find(item => item.id === selection.id);
    if (!ch) return null;
    return {
      label: selection.kind === "character_resources"
        ? (isEn ? `Items · ${ch.name}` : `角色道具 · ${ch.name}`)
        : (isEn ? `Character · ${ch.name}` : `角色 · ${ch.name}`),
      context: `作者当前正在查看角色「${ch.name}」（characterId=${ch.id}）的${selection.kind === "character_resources" ? "持有道具与资源台账" : "角色档案"}。`,
    };
  }

  if (selection.kind === "plan") {
    for (const volume of book.planning?.volumes ?? []) {
      const plan = volume.chapters.find(item => item.id === selection.id);
      if (plan) {
        const title = plan.title?.trim() || (isEn ? `Chapter ${plan.chapterOrder}` : `第 ${plan.chapterOrder} 章`);
        return {
          label: isEn ? `Ch. ${plan.chapterOrder} outline · ${title}` : `第 ${plan.chapterOrder} 章大纲 · ${title}`,
          context: `作者当前正在查看第 ${plan.chapterOrder} 章大纲《${title}》（planId=${plan.id}，volumeId=${volume.id}）。`,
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
      label: isEn ? `Volume ${order} · ${volume.title}` : `第 ${order} 卷 · ${volume.title}`,
      context: `作者当前正在查看第 ${order} 卷《${volume.title}》（volumeId=${volume.id}）的分卷规划。`,
    };
  }

  if (selection.kind === "world" || selection.kind === "world_map") {
    return {
      label: isEn ? "Worldbuilding" : "世界观设定",
      context: "作者当前正在查看本书的世界观与势力设定。",
    };
  }

  if (selection.kind === "book_overview") {
    return {
      label: isEn ? "Book info & whole-book goal" : "作品信息与全书目标",
      context: "作者当前正在查看本书的作品基本信息、全书目标与全书发展路线。",
    };
  }

  if (selection.kind === "story") {
    return {
      label: isEn ? "Story plan & book contract" : "故事总规划与创作约定",
      context: "作者当前正在查看本书的故事总规划与书级创作约定。",
    };
  }

  if (selection.kind === "foreshadowing") {
    return {
      label: isEn ? "Foreshadowing ledger" : "伏笔与回收台账",
      context: "作者当前正在查看本书的伏笔与回收台账（可用 payoff_ledger 调整）。",
    };
  }

  if (selection.kind === "resources") {
    return {
      label: isEn ? "Resource ledger" : "关键道具与资源台账",
      context: "作者当前正在查看本书的关键道具与资源台账（可用 resource_ledger 调整）。",
    };
  }

  if (selection.kind === "characters" || selection.kind === "character_graph" || selection.kind === "character_timeline") {
    return {
      label: isEn ? "Cast & relations" : "角色阵容与关系网",
      context: "作者当前正在查看本书的角色阵容与人物关系网。",
    };
  }

  if (selection.kind === "volumes") {
    return {
      label: isEn ? "Volumes & chapter outlines" : "全书分卷与章节大纲",
      context: "作者当前正在查看本书的分卷与未写章节大纲规划。",
    };
  }

  return null;
}
