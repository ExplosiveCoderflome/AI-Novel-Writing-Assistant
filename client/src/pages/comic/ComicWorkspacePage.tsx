import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpenText,
  FilePen,
  Layers3,
  Plus,
  Sparkles,
  SquareStack,
} from "lucide-react";
import {
  createComicProject,
  importComicSourceBundle,
  listComicProjects,
  type ComicProject,
  type ComicSourceType,
  type CreateComicProjectPayload,
} from "@/api/comic";
import { ComicImageGenerationNotice } from "@/pages/comic/ComicImageGenerationNotice";
import { getNovelList } from "@/api/novel/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import SelectControl from "@/components/common/SelectControl";
import { COMIC_FORMATS, COMIC_SOURCES, COMIC_STYLES, comicSourceLabel, comicStatusLabel } from "./presentation/projectOptions";

export { COMIC_FORMATS, type ComicFormatDef } from "./presentation/projectOptions";

// ─── Constants ────────────────────────────────────────────────────────────────

const WIZARD_STEPS = ["source", "content", "format", "style"] as const;

function statusBadgeVariant(status: string): "default" | "secondary" | "outline" | "destructive" {
  if (status === "outlined" || status === "scripted") return "default";
  if (status === "draft") return "secondary";
  return "outline";
}
// ─── Project card ─────────────────────────────────────────────────────────────

function ProjectCard({
  project,
  busyId,
  onImport,
}: {
  project: ComicProject;
  busyId: string;
  onImport: (p: ComicProject) => void;
}) {
  useUiTranslation("comic");
  const busy = busyId === project.id;
  return (
    <Card className="rounded-lg">
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-lg leading-6">{project.title}</CardTitle>
            <Badge variant="secondary">{comicSourceLabel(project.sourceType)}</Badge>
            <Badge variant={statusBadgeVariant(project.status)}>{comicStatusLabel(project.status)}</Badge>
          </div>
          <CardDescription><UiText namespace="comic" messageKey="projectAssetSummary" values={{value1: (project._count?.episodes ?? 0), value2: (project._count?.characters ?? 0), value3: (project.sourceBundle ? (" " + uiI18n.t("contentSourceImportedSuffix", {ns: "comic"})) : "")}} /></CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button asChild type="button" size="sm">
          <Link to={`/comic/projects/${project.id}`}>
            {uiI18n.t("openWorkspace", {ns: "comic"})}<ArrowRight className="h-4 w-4" />
          </Link>
        </Button>
        {!project.sourceBundle && project.sourceType === "novel_import" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onImport(project)}
          >
            <Layers3 className="h-4 w-4" />
            {uiI18n.t("importContentSource", {ns: "comic"})}</Button>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Wizard ───────────────────────────────────────────────────────────────────

function CreateWizard({ onCreated }: { onCreated: (id: string) => void }) {
  useUiTranslation("comic");
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({
    title: "",
    sourceType: "original" as ComicSourceType,
    sourceRef: "",
    inspiration: "",
    rawText: "",
    format: "webtoon",
    style: "webtoon_color",
  });

  const { data: novels } = useQuery({
    queryKey: ["novels"],
    queryFn: () => getNovelList(),
    enabled: form.sourceType === "novel_import",
  });

  const createMut = useMutation({
    mutationFn: (payload: CreateComicProjectPayload) => createComicProject(payload),
    onSuccess: (proj) => {
      toast.success(uiI18n.t("presentation.projectCreated", { ns: "comic" }));
      onCreated(proj.id);
    },
  });

  const canNext = () => {
    if (step === 0) return form.title.trim().length > 0;
    if (step === 1) {
      if (form.sourceType === "novel_import") return Boolean(form.sourceRef);
      if (form.sourceType === "original") return form.inspiration.trim().length > 0;
      if (form.sourceType === "text_import") return form.rawText.trim().length > 0;
      return true;
    }
    return true;
  };

  const handleSubmit = () => {
    const selectedFormat = COMIC_FORMATS.find((f) => f.value === form.format) ?? COMIC_FORMATS[0];
    createMut.mutate({
      title: form.title.trim(),
      sourceType: form.sourceType,
      sourceRef: form.sourceType === "novel_import" ? form.sourceRef : undefined,
      inspiration: form.sourceType === "original" ? form.inspiration.trim() : undefined,
      rawText: form.sourceType === "text_import" ? form.rawText.trim() : undefined,
      comicFormat: selectedFormat.value,
      stylePreset: JSON.stringify({ style: form.style, format: selectedFormat.value, promptKeywords: selectedFormat.promptKeywords, imageSize: selectedFormat.imageSize }),
    });
  };

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle className="text-base">{uiI18n.t("newComicProject", {ns: "comic"})}</CardTitle>
        <div className="flex gap-2 pt-1">
          {WIZARD_STEPS.map((s, i) => (
            <span
              key={s}
              className={`rounded px-2 py-0.5 text-xs font-medium ${i === step ? "bg-primary text-primary-foreground" : i < step ? "bg-muted text-muted-foreground line-through" : "bg-muted text-muted-foreground"}`}
            >
              {uiI18n.t(`presentation.steps.${s}`, { ns: "comic" })}
            </span>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {step === 0 && (
          <>
            <div className="space-y-1">
              <label className="text-sm font-medium">{uiI18n.t("projectTitleLabel", {ns: "comic"})}</label>
              <Input
                placeholder={uiI18n.t("comicTitlePlaceholder", {ns: "comic"})}
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">{uiI18n.t("contentSourceLabel", {ns: "comic"})}</label>
              <div className="flex flex-wrap gap-2">
                {COMIC_SOURCES.filter(t => t !== "comic_import").map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, sourceType: t }))}
                    className={`rounded-full border px-3 py-1 text-sm transition-colors ${form.sourceType === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-muted hover:bg-accent"}`}
                  >
                    {comicSourceLabel(t)}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            {form.sourceType === "novel_import" && (
              <div className="space-y-1">
                <label className="text-sm font-medium">{uiI18n.t("selectNovelLabel", {ns: "comic"})}</label>
                <SelectControl
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                  value={form.sourceRef}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm((f) => ({ ...f, sourceRef: e.target.value }))}
                >
                  <option value="">{uiI18n.t("selectNovelPlaceholder", {ns: "comic"})}</option>
                  {novels?.data?.items?.map((n) => (
                    <option key={n.id} value={n.id}>{n.title ?? uiI18n.t("untitledLabel", {ns: "comic"})}</option>
                  ))}
                </SelectControl>
              </div>
            )}
            {form.sourceType === "original" && (
              <div className="space-y-1">
                <label className="text-sm font-medium">{uiI18n.t("storyInspirationLabel", {ns: "comic"})}</label>
                <textarea
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm resize-y min-h-[120px]"
                  placeholder={uiI18n.t("storyInspirationPlaceholder", {ns: "comic"})}
                  rows={6}
                  value={form.inspiration}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setForm((f) => ({ ...f, inspiration: e.target.value }))}
                />
              </div>
            )}
            {form.sourceType === "text_import" && (
              <div className="space-y-1">
                <label className="text-sm font-medium">{uiI18n.t("pasteOriginalTextLabel", {ns: "comic"})}</label>
                <textarea
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm resize-y min-h-[160px]"
                  placeholder={uiI18n.t("pasteNovelTextPlaceholder", {ns: "comic"})}
                  rows={8}
                  value={form.rawText}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setForm((f) => ({ ...f, rawText: e.target.value }))}
                />
              </div>
            )}
          </>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div>
              <label className="text-sm font-medium">{uiI18n.t("comicFormatLabel", {ns: "comic"})}</label>
              <p className="text-xs text-muted-foreground mt-0.5">{uiI18n.t("comicFormatDescription", {ns: "comic"})}</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {COMIC_FORMATS.map((fmt) => {
                const selected = form.format === fmt.value;
                return (
                  <button
                    key={fmt.value}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, format: fmt.value }))}
                    className={`relative flex flex-col rounded-lg border p-2 text-left transition-all ${selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-muted/40 hover:bg-accent"}`}
                  >
                    {fmt.tag && (
                      <span className={`absolute right-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${selected ? "bg-primary text-primary-foreground" : "bg-muted-foreground/20 text-muted-foreground"}`}>
                        {fmt.tag}
                      </span>
                    )}
                    <div className={`mb-2 flex items-center justify-center rounded ${fmt.imageSize === "1536x1024" ? "aspect-video" : "aspect-[2/3]"} w-full overflow-hidden ${selected ? "text-primary" : "text-muted-foreground"}`}>
                      {fmt.layoutSvg}
                    </div>
                    <span className={`text-xs font-semibold ${selected ? "text-primary" : ""}`}>{fmt.label}</span>
                    <span className="mt-0.5 line-clamp-2 text-[10px] leading-tight text-muted-foreground">{fmt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-2">
            <label className="text-sm font-medium">{uiI18n.t("artStylePresetsLabel", {ns: "comic"})}</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {COMIC_STYLES.map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, style }))}
                  className={`rounded-lg border p-3 text-sm font-medium transition-colors ${form.style === style ? "border-primary bg-primary/10 text-primary" : "border-border bg-muted hover:bg-accent"}`}
                >
                  {uiI18n.t(`presentation.styles.${style}.label`, { ns: "comic" })}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-between pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={step === 0}
            onClick={() => setStep((s) => s - 1)}
          >{uiI18n.t("previousStep", {ns: "comic"})}</Button>
          {step < WIZARD_STEPS.length - 1 ? (
            <Button
              type="button"
              size="sm"
              disabled={!canNext()}
              onClick={() => setStep((s) => s + 1)}
            >{uiI18n.t("nextStep", {ns: "comic"})}</Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={createMut.isPending || !canNext()}
              onClick={handleSubmit}
            >
              {createMut.isPending ? uiI18n.t("creatingStatus", {ns: "comic"}) : uiI18n.t("createProject", {ns: "comic"})}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ComicWorkspacePage() {
  useUiTranslation("comic");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [showWizard, setShowWizard] = useState(false);
  const [busyId, setBusyId] = useState("");

  const { data: projects = [], isLoading } = useQuery({
    queryKey: ["comic", "projects"],
    queryFn: listComicProjects,
  });

  const importMut = useMutation({
    mutationFn: (projectId: string) => importComicSourceBundle(projectId),
    onMutate: (id) => setBusyId(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comic", "projects"] });
      toast.success(uiI18n.t("contentSourceImported", { ns: "comic" }));
    },
    onSettled: () => setBusyId(""),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <SquareStack className="h-6 w-6 text-primary" />
            {uiI18n.t("comicAdaptationWorkspace", {ns: "comic"})}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{uiI18n.t("comicAdaptationSubtitle", {ns: "comic"})}</p>
        </div>
        <Button type="button" onClick={() => setShowWizard((v) => !v)}>
          <Plus className="h-4 w-4" />
          {uiI18n.t("newProject", {ns: "comic"})}</Button>
      </div>

      <ComicImageGenerationNotice />

      {showWizard && (
        <CreateWizard
          onCreated={(id) => {
            setShowWizard(false);
            queryClient.invalidateQueries({ queryKey: ["comic", "projects"] });
            navigate(`/comic/projects/${id}`);
          }}
        />
      )}

      {isLoading && (
        <div className="py-12 text-center text-muted-foreground text-sm">{uiI18n.t("loadingStatus", {ns: "comic"})}</div>
      )}

      {!isLoading && projects.length === 0 && !showWizard && (
        <Card className="py-16 text-center">
          <CardContent className="flex flex-col items-center gap-4">
            <FilePen className="h-10 w-10 text-muted-foreground/40" />
            <p className="text-muted-foreground">{uiI18n.t("noComicProjectsHint", {ns: "comic"})}</p>
            <Button type="button" onClick={() => setShowWizard(true)}>
              <Plus className="h-4 w-4" />
              {uiI18n.t("newProject", {ns: "comic"})}</Button>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {projects.map((proj) => (
          <ProjectCard
            key={proj.id}
            project={proj}
            busyId={busyId}
            onImport={(p) => importMut.mutate(p.id)}
          />
        ))}
      </div>
    </div>
  );
}
