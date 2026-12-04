import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { GenreTreeNode } from "@/api/genre";
import { AssetTreeNavigator } from "@/components/assetLibrary";
import { Button } from "@/components/ui/button";
import { countGenreNovelBindingsInSubtree, findGenreNode } from "../genreManagement.shared";

interface GenreTreeBrowserProps {
  nodes: GenreTreeNode[];
  onCreateChild: (parentId: string) => void;
  onEdit: (genreId: string) => void;
  onDelete: (genre: GenreTreeNode) => void;
  deletingId?: string;
  initialSelectedId?: string;
}

function findGenrePath(nodes: GenreTreeNode[], targetId: string, parents: string[] = []): string[] {
  for (const node of nodes) {
    const nextPath = [...parents, node.name];
    if (node.id === targetId) return nextPath;
    const childPath = findGenrePath(node.children, targetId, nextPath);
    if (childPath.length > 0) return childPath;
  }
  return [];
}

export default function GenreTreeBrowser({
  nodes,
  onCreateChild,
  onEdit,
  onDelete,
  deletingId,
  initialSelectedId,
}: GenreTreeBrowserProps) {
  useUiTranslation("genres");
  const [selectedId, setSelectedId] = useState(initialSelectedId || nodes[0]?.id || "");
  const selectedNode = useMemo(() => findGenreNode(nodes, selectedId), [nodes, selectedId]);
  const selectedPath = useMemo(() => findGenrePath(nodes, selectedId), [nodes, selectedId]);

  useEffect(() => {
    if (initialSelectedId && findGenreNode(nodes, initialSelectedId)) {
      setSelectedId(initialSelectedId);
      return;
    }
    if (!selectedNode && nodes[0]) setSelectedId(nodes[0].id);
  }, [initialSelectedId, nodes, selectedNode]);

  if (!selectedNode) return null;

  const boundNovelCount = countGenreNovelBindingsInSubtree(selectedNode);
  const deleteDisabled = boundNovelCount > 0;

  return (
    <div className="grid min-h-[26rem] flex-1 rounded-lg border border-border/70 bg-background max-lg:grid-cols-1 lg:h-full lg:grid-cols-[320px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
      <AssetTreeNavigator
        fill
        nodes={nodes}
        selectedId={selectedId}
        onSelect={setSelectedId}
        title={uiI18n.t("genreCatalog", {ns: "genres"})}
        hint={uiI18n.t("clickNodeForDetails", {ns: "genres"})}
        ariaLabel={uiI18n.t("genreTreeAriaLabel", {ns: "genres"})}
      />

      <section className="flex min-h-0 min-w-0 flex-col" aria-labelledby="selected-genre-title">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3">
          <div className="truncate text-xs text-muted-foreground">{selectedPath.join(" / ")}</div>
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => onCreateChild(selectedNode.id)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {uiI18n.t("addChild", {ns: "genres"})}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onEdit(selectedNode.id)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {uiI18n.t("edit", {ns: "genres"})}</Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              disabled={deleteDisabled || deletingId === selectedNode.id}
              title={deleteDisabled ? uiI18n.t("genreInUseWarning", {ns: "genres"}) : undefined}
              onClick={() => onDelete(selectedNode)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {deletingId === selectedNode.id ? uiI18n.t("deleting", {ns: "genres"}) : uiI18n.t("delete", {ns: "genres"})}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6">
          <div className="max-w-3xl">
            <div className="text-xs font-medium tracking-[0.16em] text-muted-foreground">{uiI18n.t("genreBase", {ns: "genres"})}</div>
            <h2 id="selected-genre-title" className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
              {selectedNode.name}
            </h2>
            <p className="mt-4 text-sm leading-7 text-muted-foreground">
              {selectedNode.description?.trim() || uiI18n.t("genreDescriptionMissing", {ns: "genres"})}
            </p>

            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-y border-border/70 py-3 text-xs text-muted-foreground">
              <span>{(uiI18n.t("directlyLinked", {ns: "genres"}) + " ")}<strong className="ml-1 font-semibold text-foreground">{selectedNode.novelCount}</strong></span>
              <span>{(uiI18n.t("subGenres", {ns: "genres"}) + " ")}<strong className="ml-1 font-semibold text-foreground">{selectedNode.childCount}</strong></span>
              <span>{(uiI18n.t("branchWorks", {ns: "genres"}) + " ")}<strong className="ml-1 font-semibold text-foreground">{boundNovelCount}</strong></span>
            </div>

            {selectedNode.template?.trim() ? (
              <div className="mt-5 border-l-2 border-foreground/20 pl-4">
                <div className="text-sm font-semibold text-foreground">{uiI18n.t("aiUsageTendency", {ns: "genres"})}</div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                  {selectedNode.template}
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
