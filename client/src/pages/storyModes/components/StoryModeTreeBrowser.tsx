import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { StoryModeTreeNode } from "@/api/storyMode";
import { AssetTreeNavigator } from "@/components/assetLibrary";
import StoryModeProfileDetails from "@/components/storyModes/StoryModeProfileDetails";
import { Button } from "@/components/ui/button";

interface StoryModeTreeBrowserProps {
  nodes: StoryModeTreeNode[];
  onCreateChild: (parentId: string) => void;
  onEdit: (storyModeId: string) => void;
  onDelete: (node: StoryModeTreeNode) => void;
  deletingId?: string;
  initialSelectedId?: string;
}

function findNode(nodes: StoryModeTreeNode[], targetId: string): StoryModeTreeNode | null {
  for (const node of nodes) {
    if (node.id === targetId) return node;
    const child = findNode(node.children, targetId);
    if (child) return child;
  }
  return null;
}

function findPath(nodes: StoryModeTreeNode[], targetId: string, parents: string[] = []): string[] {
  for (const node of nodes) {
    const nextPath = [...parents, node.name];
    if (node.id === targetId) return nextPath;
    const childPath = findPath(node.children, targetId, nextPath);
    if (childPath.length > 0) return childPath;
  }
  return [];
}

function countBindings(node: StoryModeTreeNode): number {
  return node.novelCount + node.children.reduce((total, child) => total + countBindings(child), 0);
}

export default function StoryModeTreeBrowser({
  nodes,
  onCreateChild,
  onEdit,
  onDelete,
  deletingId,
  initialSelectedId,
}: StoryModeTreeBrowserProps) {
  useUiTranslation("storyModes");
  const [selectedId, setSelectedId] = useState(initialSelectedId || nodes[0]?.id || "");
  const selectedNode = useMemo(() => findNode(nodes, selectedId), [nodes, selectedId]);
  const selectedPath = useMemo(() => findPath(nodes, selectedId), [nodes, selectedId]);

  useEffect(() => {
    if (initialSelectedId && findNode(nodes, initialSelectedId)) {
      setSelectedId(initialSelectedId);
      return;
    }
    if (!selectedNode && nodes[0]) setSelectedId(nodes[0].id);
  }, [initialSelectedId, nodes, selectedNode]);

  if (!selectedNode) return null;

  const boundNovelCount = countBindings(selectedNode);
  const deleteDisabled = boundNovelCount > 0;
  const canCreateChild = !selectedNode.parentId;

  return (
    <div className="grid min-h-[26rem] flex-1 rounded-lg border border-border/70 bg-background max-lg:grid-cols-1 lg:h-full lg:grid-cols-[320px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
      <AssetTreeNavigator
        fill
        nodes={nodes}
        selectedId={selectedId}
        onSelect={setSelectedId}
        title={uiI18n.t("progressionModeCatalog", {ns: "storyModes"})}
        hint={uiI18n.t("selectModeForContract", {ns: "storyModes"})}
        ariaLabel={uiI18n.t("storyModeTreeAriaLabel", {ns: "storyModes"})}
      />

      <section className="flex min-h-0 min-w-0 flex-col" aria-labelledby="selected-story-mode-title">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3">
          <div className="truncate text-xs text-muted-foreground">{selectedPath.join(" / ")}</div>
          <div className="flex items-center gap-1">
            {canCreateChild ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => onCreateChild(selectedNode.id)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {uiI18n.t("addChild", {ns: "storyModes"})}</Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" onClick={() => onEdit(selectedNode.id)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {uiI18n.t("edit", {ns: "storyModes"})}</Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              disabled={deleteDisabled || deletingId === selectedNode.id}
              title={deleteDisabled ? uiI18n.t("modeInUseWarning", {ns: "storyModes"}) : undefined}
              onClick={() => onDelete(selectedNode)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {deletingId === selectedNode.id ? uiI18n.t("deleting", {ns: "storyModes"}) : uiI18n.t("delete", {ns: "storyModes"})}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 sm:px-7 sm:py-8">
          <StoryModeProfileDetails node={selectedNode} titleId="selected-story-mode-title" />
        </div>
      </section>
    </div>
  );
}
