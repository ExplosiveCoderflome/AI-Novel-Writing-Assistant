import {promptCatalogTitle,promptCatalogDescription} from "../presentation/metadata";
import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type { ReactNode } from "react";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { Maximize2, Minimize2 } from "lucide-react";
import type { PromptCatalogItem, PromptSlotOverrideScope } from "@/api/promptWorkbench";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import SelectControl from "@/components/common/SelectControl";
import { ENTRYPOINT_OPTIONS, OUTPUT_TYPE_LABELS } from "../promptWorkbenchLabels";

interface PromptEditorShellProps {
  prompt: PromptCatalogItem;
  immersive?: boolean;
  onImmersiveChange?: (next: boolean) => void;
  entrypoint: string;
  onEntrypointChange: (entrypoint: string) => void;
  scope: PromptSlotOverrideScope;
  onScopeChange: (scope: PromptSlotOverrideScope) => void;
  selectedNovelId: string;
  onNovelChange: (novelId: string) => void;
  novels: Array<{ id: string; title?: string | null }>;
  selectedChapterId: string;
  onChapterChange: (chapterId: string) => void;
  chapters: Array<{ id: string; title?: string | null; order?: number | null; hasContent?: boolean }>;
  bodyPanel: ReactNode;
  contextPanel?: ReactNode;
  runBar: ReactNode;
  simplified?: boolean;
  heading?: string;
  advanced?: boolean;
}

export function PromptEditorShell(props: PromptEditorShellProps) {
  const { t } = useUiTranslation("promptWorkbench");
  const { prompt, immersive = false, simplified = false, scope, advanced = false } = props;
  const globalOnly = prompt.management?.slotScope === "global";
  return (
    <section className="flex h-full min-h-0 flex-col bg-background">
      <header className="shrink-0 border-b border-border bg-card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold">{props.heading || promptCatalogTitle(prompt)}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{simplified
              ? uiI18n.t("adjustTheProseTemplateAndCompareTestResultsUsing", {ns: "promptWorkbench"})
              : promptCatalogDescription(prompt)}</p>
          </div>
          {props.onImmersiveChange ? (
            <Button variant="ghost" size="sm" onClick={() => props.onImmersiveChange?.(!immersive)}>
              {immersive ? <Minimize2 className="mr-2 h-4 w-4" /> : <Maximize2 className="mr-2 h-4 w-4" />}
              {immersive ? uiI18n.t("exitFocusMode", {ns: "promptWorkbench"}) : uiI18n.t("focusMode", {ns: "promptWorkbench"})}
            </Button>
          ) : null}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {!simplified && !globalOnly ? (
            <Tabs value={scope} onValueChange={(value) => props.onScopeChange(value as PromptSlotOverrideScope)}>
              <TabsList>
                <TabsTrigger value="global">{advanced ? uiI18n.t("templateDraft", {ns: "promptWorkbench"}) : uiI18n.t("allNovels", {ns: "promptWorkbench"})}</TabsTrigger>
                <TabsTrigger value="novel">{advanced ? uiI18n.t("thisNovelSTemplate", {ns: "promptWorkbench"}) : uiI18n.t("selectedNovel", {ns: "promptWorkbench"})}</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
          {scope === "novel" ? (
            <SelectControl value={props.selectedNovelId} onChange={(event) => props.onNovelChange(event.target.value)}
              aria-label={uiI18n.t("applyToNovel", {ns: "promptWorkbench"})} className="h-9 max-w-72 rounded-md border border-input bg-background px-3 text-sm">
              <option value="">{advanced ? uiI18n.t("chooseANovelOptionalForEditing", {ns: "promptWorkbench"}) : uiI18n.t("chooseANovelToCustomize", {ns: "promptWorkbench"})}</option>
              {props.novels.map((novel) => <option key={novel.id} value={novel.id}>{novel.title || novel.id}</option>)}
            </SelectControl>
          ) : null}
          <span className="text-xs text-muted-foreground">{globalOnly ? t("completion.allNovelsScope") : advanced
            ? (scope === "novel" && props.selectedNovelId ? uiI18n.t("appliesOnlyToThisNovelAfterSaving", {ns: "promptWorkbench"}) : uiI18n.t("editFreelyAndChooseANovelWhenSaving", {ns: "promptWorkbench"}))
            : scope === "global" ? uiI18n.t("defaultRequirementsForAllNovelsIndividualNovelSettingsTake", {ns: "promptWorkbench"}) : uiI18n.t("onlyAffectsTheSelectedNovel", {ns: "promptWorkbench"})}</span>
        </div>
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer">{uiI18n.t("previewSettingsAndPromptInformation", {ns: "promptWorkbench"})}</summary>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">{uiI18n.t("simulateAnEntryPoint", {ns: "promptWorkbench"})}<SelectControl value={props.entrypoint} onChange={(event) => props.onEntrypointChange(event.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2">
                {ENTRYPOINT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </SelectControl>
            </label>
            {scope === "novel" && props.selectedNovelId ? (
              <label className="flex items-center gap-2">{uiI18n.t("previewChapter", {ns: "promptWorkbench"})}<SelectControl value={props.selectedChapterId} onChange={(event) => props.onChapterChange(event.target.value)}
                  className="h-8 max-w-72 rounded-md border border-input bg-background px-2">
                  <option value="">{uiI18n.t("selectChapter", {ns: "promptWorkbench"})}</option>
                  {props.chapters.map((chapter) => <option key={chapter.id} value={chapter.id}><UiText namespace="promptWorkbench" messageKey="chapter" values={{value1: (chapter.order == null ? "?" : formatNumber(chapter.order)), value2: (chapter.title || uiI18n.t("untitledChapter", {ns: "promptWorkbench"})), value3: (chapter.hasContent ? "" : uiI18n.t("noManuscript", {ns: "promptWorkbench"}))}} /></option>)}
                </SelectControl>
              </label>
            ) : <span>{uiI18n.t("previewWithSampleContentWithoutEditingTheManuscript", {ns: "promptWorkbench"})}</span>}
            <span className="break-all"><UiText namespace="promptWorkbench" messageKey="contextBudgetTokens" values={{key: (prompt.key), value2: (OUTPUT_TYPE_LABELS[prompt.outputType] ?? prompt.outputType), maxTokensBudget: formatNumber(prompt.contextPolicy.maxTokensBudget)}} /></span>
          </div>
        </details>
      </header>
      <div className={cn("min-h-0 flex-1", immersive && "px-4 py-4")}>
        {props.contextPanel ? (
          <WorkspaceColumns layoutId="prompt-context" className="h-full min-h-0 workspace-split" gap={0} minCenter={220}
            right={{ label: t("completion.resizeReferences"), initial: "30%", min: 160 }}>
            <div className={cn("h-full min-h-0 overflow-y-auto px-5 py-5 pb-12", immersive && "bg-card px-8 py-7 pb-32")}>
              {props.bodyPanel}
            </div>
            <div className="h-full min-h-0 bg-muted/20">{props.contextPanel}</div>
          </WorkspaceColumns>
        ) : (
          <div className={cn("h-full min-h-0 overflow-y-auto px-5 py-5 pb-12", immersive && "bg-card px-8 py-7 pb-32")}>
            {props.bodyPanel}
          </div>
        )}
      </div>
      {props.runBar}
    </section>
  );
}
