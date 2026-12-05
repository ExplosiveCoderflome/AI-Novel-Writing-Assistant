import type { ApiResponse } from "@ai-novel/shared/types/api";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { normalizeWritingLanguage, type WritingLanguage } from "@ai-novel/shared/types/novel";
import type { NovelStoryMode, StoryModeProfile } from "@ai-novel/shared/types/storyMode";
import { matchesAssetLanguage, resolveBuiltInAssetLanguage } from "@ai-novel/shared/types/writingLanguageDefaults";
import { apiClient } from "./client";

export interface StoryModeTreeNode extends NovelStoryMode {
  childCount: number;
  novelCount: number;
  children: StoryModeTreeNode[];
}

export interface StoryModeTreeDraft {
  name: string;
  description?: string;
  template?: string;
  profile: StoryModeProfile;
  children: StoryModeTreeDraft[];
}

export interface StoryModeOption {
  id: string;
  name: string;
  label: string;
  path: string;
  level: number;
  description?: string | null;
  template?: string | null;
  profile: StoryModeProfile;
}

export async function getStoryModeTree() {
  const { data } = await apiClient.get<ApiResponse<StoryModeTreeNode[]>>("/story-modes");
  return data;
}

export async function createStoryModeTree(payload: {
  name: string;
  description?: string;
  template?: string;
  profile: StoryModeProfile;
  parentId?: string | null;
  children?: StoryModeTreeDraft[];
}) {
  const { data } = await apiClient.post<ApiResponse<NovelStoryMode>>("/story-modes", payload);
  return data;
}

export async function createStoryModeChildren(payload: {
  parentId: string;
  drafts: StoryModeTreeDraft[];
}) {
  const { data } = await apiClient.post<ApiResponse<NovelStoryMode[]>>("/story-modes/batch-children", payload);
  return data;
}

export async function updateStoryMode(
  id: string,
  payload: Partial<{
    name: string;
    description: string | null;
    template: string | null;
    profile: StoryModeProfile;
    parentId: string | null;
  }>,
) {
  const { data } = await apiClient.put<ApiResponse<NovelStoryMode>>(`/story-modes/${id}`, payload);
  return data;
}

export async function deleteStoryMode(id: string) {
  const { data } = await apiClient.delete<ApiResponse<null>>(`/story-modes/${id}`);
  return data;
}

export async function generateStoryModeTree(payload: {
  prompt: string;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}) {
  const { data } = await apiClient.post<ApiResponse<StoryModeTreeDraft>>("/story-modes/generate", payload);
  return data;
}

export async function generateStoryModeChild(payload: {
  parentId: string;
  prompt?: string;
  count?: number;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}) {
  const { data } = await apiClient.post<ApiResponse<StoryModeTreeDraft[]>>("/story-modes/generate-child", payload);
  return data;
}

export async function generateStoryModeExpansion(payload: {
  parentId?: string;
  prompt?: string;
  count?: number;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
  maxTokens?: number;
}) {
  const { data } = await apiClient.post<ApiResponse<StoryModeTreeDraft[]>>("/story-modes/generate-expansion", payload);
  return data;
}

export function filterStoryModeTreeForLanguage(
  nodes: StoryModeTreeNode[],
  language: WritingLanguage,
  selectedIds: Iterable<string> = [],
): StoryModeTreeNode[] {
  const targetLanguage = normalizeWritingLanguage(language);
  const keepIds = new Set(Array.from(selectedIds).filter(Boolean));
  const filterNodes = (items: StoryModeTreeNode[]): StoryModeTreeNode[] => {
    const result: StoryModeTreeNode[] = [];
    for (const node of items) {
      const children = filterNodes(node.children);
      const assetLanguage = resolveBuiltInAssetLanguage("storyMode", node.id);
      if (matchesAssetLanguage(assetLanguage, targetLanguage) || keepIds.has(node.id) || children.length > 0) {
        result.push({ ...node, children });
      }
    }
    return result;
  };
  return filterNodes(nodes);
}

export function flattenStoryModeTreeOptions(
  nodes: StoryModeTreeNode[],
  level = 0,
  path: string[] = [],
): StoryModeOption[] {
  return nodes.flatMap((node) => {
    const nextPath = [...path, node.name];
    const current: StoryModeOption = {
      id: node.id,
      name: node.name,
      label: `${level > 0 ? `${"· ".repeat(level)}` : ""}${node.name}`,
      path: nextPath.join(" / "),
      level,
      description: node.description ?? null,
      template: node.template ?? null,
      profile: node.profile,
    };
    return [current, ...flattenStoryModeTreeOptions(node.children, level + 1, nextPath)];
  });
}
