import { authorText } from "../../i18n/index.ts";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import { getLocale, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  BookOpen,
  CircleAlert,
  FileText,
  Layers3,
  LoaderCircle,
  Plus,
  Sparkles,
  Tags,
} from "lucide-react";
import {
  deleteGenre,
  filterGenreTreeForLanguage,
  flattenGenreTreeOptions,
  getGenreTree,
  type GenreTreeNode,
} from "@/api/genre";
import { queryKeys } from "@/api/queryKeys";
import {
  AssetLibraryEmptyState,
  AssetLibraryHeader,
  AssetLibraryRecommendation,
  AssetLibrarySection,
  AssetLibraryStatusGrid,
  type AssetLibraryStatusItem,
} from "@/components/assetLibrary";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import GenreCreateDialog from "./components/GenreCreateDialog";
import GenreEditDialog from "./components/GenreEditDialog";
import GenreTreeBrowser from "./components/GenreTreeBrowser";
import {
  collectDescendantIds,
  countGenreNovelBindingsInSubtree,
  countGenres,
  findGenreNode,
} from "./genreManagement.shared";

export default function GenreManagementPage() {
  useUiTranslation("genres");
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [defaultParentId, setDefaultParentId] = useState("");
  const [editingGenreId, setEditingGenreId] = useState("");
  const [showAllLanguages, setShowAllLanguages] = useState(false);

  const genreTreeQuery = useQuery({
    queryKey: queryKeys.genres.all,
    queryFn: getGenreTree,
  });

  const assetLanguage = normalizeWritingLanguage(getLocale());
  const fullGenreTree = genreTreeQuery.data?.data ?? [];
  const genreTree = useMemo(
    () => (showAllLanguages ? fullGenreTree : filterGenreTreeForLanguage(fullGenreTree, assetLanguage)),
    [assetLanguage, fullGenreTree, showAllLanguages],
  );
  const parentOptions = useMemo(() => flattenGenreTreeOptions(genreTree), [genreTree]);
  const totalGenres = useMemo(() => countGenres(genreTree), [genreTree]);
  const linkedNovelCount = useMemo(
    () => genreTree.reduce((total, node) => total + countGenreNovelBindingsInSubtree(node), 0),
    [genreTree],
  );
  const describedGenreCount = useMemo(
    () => parentOptions.filter((option) => Boolean(option.description?.trim())).length,
    [parentOptions],
  );
  const firstGenreWithoutDescription = useMemo(
    () => parentOptions.find((option) => !option.description?.trim()) ?? null,
    [parentOptions],
  );
  const editingGenre = useMemo(
    () => (editingGenreId ? findGenreNode(fullGenreTree, editingGenreId) : null),
    [editingGenreId, fullGenreTree],
  );
  const blockedParentIds = useMemo(
    () => editingGenre ? new Set([editingGenre.id, ...collectDescendantIds(editingGenre)]) : new Set<string>(),
    [editingGenre],
  );
  const statusUnavailable = genreTreeQuery.isLoading || genreTreeQuery.isError;
  const statusItems = useMemo<AssetLibraryStatusItem[]>(() => [
    {
      key: "genres",
      label: uiI18n.t("genreBase", {ns: "genres"}),
      value: statusUnavailable ? "—" : totalGenres,
      detail: uiI18n.t("statusGenresDetail", {ns: "genres"}),
      icon: Tags,
      tone: statusUnavailable ? "neutral" : "info",
    },
    {
      key: "roots",
      label: uiI18n.t("statusRootCategories", {ns: "genres"}),
      value: statusUnavailable ? "—" : genreTree.length,
      detail: uiI18n.t("statusRootCategoriesDetail", {ns: "genres"}),
      icon: Layers3,
    },
    {
      key: "novels",
      label: uiI18n.t("statusLinkedNovels", {ns: "genres"}),
      value: statusUnavailable ? "—" : linkedNovelCount,
      detail: uiI18n.t("statusLinkedNovelsDetail", {ns: "genres"}),
      icon: BookOpen,
      tone: statusUnavailable ? "neutral" : linkedNovelCount > 0 ? "success" : "neutral",
    },
    {
      key: "descriptions",
      label: uiI18n.t("statusDescriptions", {ns: "genres"}),
      value: statusUnavailable ? "—" : `${describedGenreCount}/${totalGenres}`,
      detail: uiI18n.t("statusDescriptionsDetail", {ns: "genres"}),
      icon: FileText,
      tone: statusUnavailable
        ? "neutral"
        : totalGenres > describedGenreCount ? "warning" : "success",
    },
  ], [
    assetLanguage,
    describedGenreCount,
    genreTree.length,
    linkedNovelCount,
    statusUnavailable,
    totalGenres,
  , uiI18n.resolvedLanguage]);

  const deleteMutation = useMutation({
    mutationFn: (genreId: string) => deleteGenre(genreId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.genres.all });
      toast.success(uiI18n.t("genreDeleted", { ns: "interaction" }));
    },
  });

  const handleCreateRoot = () => {
    setDefaultParentId("");
    setCreateDialogOpen(true);
  };

  const handleCreateChild = (parentId: string) => {
    setDefaultParentId(parentId);
    setCreateDialogOpen(true);
  };

  const handleDelete = (genre: GenreTreeNode) => {
    const descendantCount = collectDescendantIds(genre).length;
    const message = descendantCount > 0
      ? authorText("deleteGenreTree", { name: genre.name, total: descendantCount })
      : authorText("deleteGenre", { name: genre.name });
    const confirmed = window.confirm(message);
    if (!confirmed) {
      return;
    }
    deleteMutation.mutate(genre.id);
  };

  const recommendation = genreTreeQuery.isError ? (
    <AssetLibraryRecommendation
      icon={CircleAlert}
      title={uiI18n.t("reloadGenreBase", {ns: "genres"})}
      description={uiI18n.t("genreLoadErrorDescription", {ns: "genres"})}
      tone="danger"
      action={(
        <Button type="button" variant="outline" onClick={() => void genreTreeQuery.refetch()}>{uiI18n.t("reload", {ns: "genres"})}</Button>
      )}
    />
  ) : genreTreeQuery.isLoading ? (
    <AssetLibraryRecommendation
      icon={LoaderCircle}
      title={uiI18n.t("checkingGenreBaseStatus", {ns: "genres"})}
      description={uiI18n.t("checkingGenreBaseStatusDescription", {ns: "genres"})}
      tone="neutral"
    />
  ) : totalGenres === 0 ? (
    <AssetLibraryRecommendation
      icon={Sparkles}
      title={uiI18n.t("createFirstGenreBaseTree", {ns: "genres"})}
      description={uiI18n.t("createFirstGenreBaseTreeDescription", {ns: "genres"})}
      action={(
        <Button type="button" onClick={handleCreateRoot}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {uiI18n.t("createGenreBase", {ns: "genres"})}</Button>
      )}
    />
  ) : firstGenreWithoutDescription ? (
    <AssetLibraryRecommendation
      icon={FileText}
      title={uiI18n.t("addGenreDescriptionForName", {ns: "genres", name: uiTextValue((firstGenreWithoutDescription.name), "template")})}
      description={uiI18n.t("genreDescriptionHelp", {ns: "genres"})}
      tone="warning"
      action={(
        <Button
          type="button"
          variant="outline"
          onClick={() => setEditingGenreId(firstGenreWithoutDescription.id)}
        >{uiI18n.t("addDescription", {ns: "genres"})}</Button>
      )}
    />
  ) : (
    <AssetLibraryRecommendation
      icon={Sparkles}
      title={uiI18n.t("genreBaseSupportsBookCreation", {ns: "genres"})}
      description={uiI18n.t("genreDescriptionsCoverageHint", {ns: "genres"})}
      tone="success"
      action={(
        <Button type="button" variant="outline" onClick={handleCreateRoot}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {uiI18n.t("expandGenres", {ns: "genres"})}</Button>
      )}
    />
  );

  return (
    <div className="flex min-h-full flex-1 flex-col gap-5">
      <GenreCreateDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        parentOptions={parentOptions}
        defaultParentId={defaultParentId}
      />

      <GenreEditDialog
        open={Boolean(editingGenre)}
        genre={editingGenre}
        onOpenChange={(open) => {
          if (!open) {
            setEditingGenreId("");
          }
        }}
        parentOptions={parentOptions}
        blockedParentIds={blockedParentIds}
      />

      <AssetLibraryHeader
        icon={Tags}
        context={uiI18n.t("headerContext", {ns: "genres"})}
        title={uiI18n.t("genreBaseLibrary", {ns: "genres"})}
        description={uiI18n.t("genreBaseLibraryDescription", {ns: "genres"})}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setShowAllLanguages((prev) => !prev)}>
              {showAllLanguages
                ? uiI18n.t("currentLanguageOnly", {ns: "common"})
                : uiI18n.t("showAllLanguages", {ns: "common"})}
            </Button>
            <Button type="button" onClick={handleCreateRoot}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {uiI18n.t("createGenreBaseTreeTitle", {ns: "genres"})}</Button>
          </div>
        )}
      />

      <AssetLibraryStatusGrid items={statusItems} />

      {recommendation}

      <AssetLibrarySection
        fill
        title={uiI18n.t("genreStructure", {ns: "genres"})}
        description={uiI18n.t("genreStructureDescription", {ns: "genres"})}
      >
        {genreTreeQuery.isLoading ? (
          <div
            className="flex min-h-40 flex-col items-center justify-center rounded-md border border-dashed border-border px-5 py-8 text-center"
            role="status"
          >
            <LoaderCircle className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
            <div className="mt-3 text-sm font-semibold text-foreground">{uiI18n.t("loadingGenreStructure", {ns: "genres"})}</div>
            <div className="mt-1 text-sm text-muted-foreground">{uiI18n.t("genreSyncPleaseWait", {ns: "genres"})}</div>
          </div>
        ) : null}

        {genreTreeQuery.isError ? (
          <AssetLibraryEmptyState
            icon={CircleAlert}
            title={uiI18n.t("genreBaseLoadFailed", {ns: "genres"})}
            description={uiI18n.t("genreBaseLoadFailedDescription", {ns: "genres"})}
            action={(
              <Button type="button" variant="outline" onClick={() => void genreTreeQuery.refetch()}>{uiI18n.t("reload", {ns: "genres"})}</Button>
            )}
          />
        ) : null}

        {!genreTreeQuery.isLoading && !genreTreeQuery.isError && genreTree.length === 0 ? (
          <AssetLibraryEmptyState
            icon={Tags}
            title={uiI18n.t("noGenreBaseForBooks", {ns: "genres"})}
            description={uiI18n.t("createFirstGenreHint", {ns: "genres"})}
            action={(
              <Button type="button" onClick={handleCreateRoot}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {uiI18n.t("createFirstGenreTree", {ns: "genres"})}</Button>
            )}
          />
        ) : null}

        {!genreTreeQuery.isLoading && !genreTreeQuery.isError && genreTree.length > 0 ? (
          <GenreTreeBrowser
            nodes={genreTree}
            initialSelectedId={searchParams.get("selectedId") ?? ""}
            onCreateChild={handleCreateChild}
            onEdit={setEditingGenreId}
            onDelete={handleDelete}
            deletingId={deleteMutation.isPending ? deleteMutation.variables : undefined}
          />
        ) : null}
      </AssetLibrarySection>
    </div>
  );
}
