import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ChevronDown, ChevronRight, FileUp, Plus, RotateCcw, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import {
  confirmOutlineImport,
  createOutline,
  deleteOutline,
  listArchivedOutlines,
  listOutlines,
  previewOutlineImport,
  restoreOutline,
  type OutlineImportPreview as OutlineImportPreviewData,
  type OutlineProject,
} from "@/api/outlines";
import { OutlineImportPreview } from "./OutlineImportPreview";
import { OutlineLibrary, OutlineSamplePage } from "./library/OutlineLibrary";
import "./library/outlineLibrary.css";

export default function OutlineListPage() {
  useUiTranslation("outlines");
  const navigate = useNavigate();
  const client = useQueryClient();
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [preview, setPreview] = useState<OutlineImportPreviewData | null>(null);
  const [pendingDelete, setPendingDelete] = useState<OutlineProject | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const query = useQuery({ queryKey: ["outlines"], queryFn: listOutlines });
  const archivedQuery = useQuery({ queryKey: ["outlines", "archived"], queryFn: listArchivedOutlines });
  const create = useMutation({
    mutationFn: (mode: "idea" | "blank") => createOutline(mode === "idea" ? "新故事大纲" : "未命名大纲"),
    onSuccess: async (result, mode) => {
      await client.invalidateQueries({ queryKey: ["outlines"] });
      navigate(`/outlines/${result.project.id}${mode === "idea" ? "?start=idea" : ""}`);
    },
  });
  const parse = useMutation({
    mutationFn: () => previewOutlineImport({
      title: "导入的大纲", text: importText, format: /^\s*#/m.test(importText) ? "markdown" : "text",
    }),
    onSuccess: setPreview,
  });
  const confirm = useMutation({
    mutationFn: (document: OutlineDocument) => confirmOutlineImport(preview!.token, document),
    onSuccess: async result => {
      setPreview(null);
      await client.invalidateQueries({ queryKey: ["outlines"] });
      navigate(`/outlines/${result.project.id}`);
    },
  });
  const remove = useMutation({
    mutationFn: (project: OutlineProject) => deleteOutline(project.id),
    onSuccess: async (_result, project) => {
      setPendingDelete(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["outlines"] }),
        client.invalidateQueries({ queryKey: ["outlines", "archived"] }),
      ]);
      toast.success(uiI18n.t("deleteOutlineSuccess", {
        ns: "outlines",
        title: uiTextValue(project.title, "template"),
      }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("deleteOutlineFailed", { ns: "outlines" }));
    },
  });
  const restore = useMutation({
    mutationFn: (project: OutlineProject) => restoreOutline(project.id),
    onSuccess: async (_result, project) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["outlines"] }),
        client.invalidateQueries({ queryKey: ["outlines", "archived"] }),
      ]);
      toast.success(uiI18n.t("restoreOutlineSuccess", {
        ns: "outlines",
        title: uiTextValue(project.title, "template"),
      }));
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("restoreOutlineFailed", { ns: "outlines" }));
    },
  });
  const projects = query.data ?? [];
  const archivedProjects = archivedQuery.data ?? [];
  const empty = query.isSuccess && projects.length === 0;
  const actions = <div className="outline-library-actions">
    <Button onClick={() => create.mutate("idea")} disabled={create.isPending}><Sparkles size={16} />{uiI18n.t("startFromIdea", {ns: "outlines"})}</Button>
    <Button variant="outline" onClick={() => create.mutate("blank")} disabled={create.isPending}><Plus size={16} />{uiI18n.t("blankOutline", {ns: "outlines"})}</Button>
    <Button variant="ghost" aria-expanded={importOpen} aria-controls="outline-import" onClick={() => setImportOpen(open => !open)}><FileUp size={16} />{uiI18n.t("currentImportOutline", {ns: "outlines"})}</Button>
  </div>;
  return <div className="outline-catalog">
    <header className="outline-catalog-heading">
      <div><h1>{uiI18n.t("currentOutlineWorkspace", {ns: "outlines"})}</h1>
        {!empty && <p>{uiI18n.t("currentStartWithAStoryIdeaAndArrangeChapters", {ns: "outlines"})}</p>}</div>
      {!empty && actions}
    </header>
    {empty && <section aria-labelledby="outline-empty-heading" className="outline-library-empty">
      <div className="outline-empty-copy">
        <h2 id="outline-empty-heading">{uiI18n.t("currentWriteYourFirstOutline", {ns: "outlines"})}</h2>
        <p>{uiI18n.t("currentWhoIsTheProtagonistAndWhatChallengeDo", {ns: "outlines"})}</p>
        {actions}
      </div>
      <OutlineSamplePage />
    </section>}
    {create.isError && <p role="alert" className="mb-4 text-sm text-destructive">{create.error.message}</p>}

    <section hidden={!importOpen} id="outline-import" aria-label={uiI18n.t("currentImportOutline", {ns: "outlines"})} className="mb-8 space-y-3 rounded-lg bg-muted/40 p-4 sm:p-5">
      <label className="block space-y-2"><span className="text-sm font-medium">{uiI18n.t("currentPasteAMarkdownOrTxtOutline", {ns: "outlines"})}</span>
        <textarea aria-label={uiI18n.t("outlineTextToImport", {ns: "outlines"})} rows={4} className="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          placeholder={uiI18n.t("currentAfterPastingReviewTheVolumeAndChapterHierarchy", {ns: "outlines"})} value={importText} disabled={parse.isPending || confirm.isPending}
          onChange={event => { setImportText(event.target.value); setPreview(null); parse.reset(); }} />
      </label>
      <Button variant="outline" disabled={!importText.trim() || parse.isPending || confirm.isPending} onClick={() => parse.mutate()}>
        {parse.isPending ? uiI18n.t("parsingInProgress", {ns: "outlines"}) : uiI18n.t("parseAndPreview", {ns: "outlines"})}
      </Button>
      {parse.isError && <p role="alert" className="text-sm text-destructive">{parse.error.message}</p>}
      {preview && <OutlineImportPreview key={preview.token} preview={preview} isConfirming={confirm.isPending}
        error={confirm.error} onConfirm={document => confirm.mutate(document)} />}
    </section>

    {query.isLoading && <p role="status" className="py-6 text-sm text-muted-foreground">{uiI18n.t("currentLoadingOutlines", {ns: "outlines"})}</p>}
    {query.isError && <p role="alert" className="py-6 text-sm text-destructive">{uiI18n.t("currentTheOutlineListCouldNotBeLoaded", {ns: "outlines"})}<Button size="sm" variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("retry", {ns: "outlines"})}</Button></p>}
    {projects.length > 0 && <OutlineLibrary projects={projects} onRequestDelete={setPendingDelete} />}

    {archivedProjects.length > 0 && (
      <section className="outline-archived-section" aria-label={uiI18n.t("archivedOutlinesHeading", { ns: "outlines", count: archivedProjects.length })}>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          aria-expanded={archivedOpen}
          onClick={() => setArchivedOpen((open) => !open)}
        >
          {archivedOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
          <Archive size={14} aria-hidden="true" />
          <span>{uiI18n.t("archivedOutlinesHeading", { ns: "outlines", count: archivedProjects.length })}</span>
        </button>
        {archivedOpen && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-muted-foreground">
              {uiI18n.t("archivedOutlinesHint", { ns: "outlines" })}
            </p>
            <ul className="divide-y divide-border/60 rounded-lg bg-muted/30 px-3">
              {archivedProjects.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">{item.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {uiI18n.t("currentRevisionV", { ns: "outlines", currentVersion: item.currentVersion })}
                      {item.outlineCounts
                        ? ` · ${uiI18n.t("currentVolumesChapters", { ns: "outlines", volumes: item.outlineCounts.volumes, chapters: item.outlineCounts.chapters })}`
                        : ""}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={restore.isPending}
                    onClick={() => restore.mutate(item)}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    {restore.isPending && restore.variables?.id === item.id
                      ? uiI18n.t("restoringOutline", { ns: "outlines" })
                      : uiI18n.t("restoreOutlineAction", { ns: "outlines" })}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    )}

    <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => { if (!open && !remove.isPending) setPendingDelete(null); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {pendingDelete ? uiI18n.t("deleteOutlineDialogTitle", { ns: "outlines", title: uiTextValue(pendingDelete.title, "template") }) : ""}
          </DialogTitle>
          <DialogDescription>
            {uiI18n.t("deleteOutlineDialogDescription", { ns: "outlines" })}
          </DialogDescription>
        </DialogHeader>
        {pendingDelete?.boundNovelId ? (
          <p className="rounded-md bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {uiI18n.t("deleteOutlineBoundBookHint", { ns: "outlines" })}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={remove.isPending} onClick={() => setPendingDelete(null)}>
            {uiI18n.t("cancelAction", { ns: "outlines" })}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!pendingDelete || remove.isPending}
            onClick={() => { if (pendingDelete) remove.mutate(pendingDelete); }}
          >
            {remove.isPending ? uiI18n.t("deletingOutline", { ns: "outlines" }) : uiI18n.t("confirmDeleteOutline", { ns: "outlines" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
