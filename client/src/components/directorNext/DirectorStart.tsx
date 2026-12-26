import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber, createUiMessageError } from "@/i18n";
import {useEffect, useId, useRef, useState, type ReactNode} from "react";
import {ArrowRight, BookOpenText, ListTree, Settings2} from "lucide-react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {directorChapterTokenLimitSchema, MAX_DIRECTOR_CHAPTER_TOKEN_LIMIT} from "@ai-novel/shared/types/director/chapterBudget";
import type {DirectorStartSetupSummary} from "@ai-novel/shared/types/director/workspace";
import {
  MAX_BOOK_DEFAULT_CHAPTER_LENGTH,
  MIN_BOOK_DEFAULT_CHAPTER_LENGTH,
  resolveLengthBudgetContract,
} from "@ai-novel/shared/types/chapterLengthControl";
import {getDirectorChapterBudgetSettings} from "@/api/settings";
import {getWorldList} from "@/api/world";
import {importNovelWorldFromLibrary} from "@/api/novelWorldSlice";
import type {CreatedNovelFoundation} from "@/api/novel/core";
import LLMSelector from "@/components/common/LLMSelector";
import {useLLMStore} from "@/store/llmStore";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {cancelDirectorRunById, createDirectorCommandKey, submitDirectorCommand, type DirectorDriver} from "@/api/directorNext";
import type {ApiHttpError} from "@/api/client";
import {queryKeys} from "@/api/queryKeys";
import PanelDisclosure from "./panel/PanelDisclosure";
import {DirectorStartSetupSummaryDisclosure} from "./DirectorBatch1Sections";
import "./panel/directorStart.css";

function StartField({label, qualifier, children}: {label: string; qualifier?: string; children: ReactNode}) {
  useUiTranslation("directorNext");
  return (
    <label className="grid min-w-0 content-start gap-2">
      <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium leading-5 text-foreground">
        {label}{qualifier && <span className="text-xs font-normal text-muted-foreground">{qualifier}</span>}
      </span>
      {children}
    </label>
  );
}

export default function DirectorStart({novelId, estimatedChapterCount, defaultChapterLength = null, nextChapter, initialStory, initialStoryFromAutoDraft = false, setupSummary, createdFoundation = null, onDismissFoundation, worldId, suggestedRange, initialDriver = "assisted"}: {
  novelId: string; estimatedChapterCount: number | null; defaultChapterLength?: number | null; nextChapter: number; initialStory: string; initialStoryFromAutoDraft?: boolean; setupSummary?: DirectorStartSetupSummary; createdFoundation?: CreatedNovelFoundation | null; onDismissFoundation?: () => void; worldId?: string | null;
  suggestedRange?: {from:number;to:number}|null;
  initialDriver?: DirectorDriver;
}) {
  useUiTranslation("directorNext");
  const [story, setStory] = useState(initialStory), [count,setCount] = useState(Math.max(estimatedChapterCount ?? 30, nextChapter));
  const [dismissedFoundation, setDismissedFoundation] = useState(false);
  const settingsDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const storyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [chapterLengthInput, setChapterLengthInput] = useState(defaultChapterLength ? String(defaultChapterLength) : "");
  const [production,setProduction] = useState(Boolean(suggestedRange)), [from,setFrom] = useState(suggestedRange?.from ?? nextChapter), [to,setTo] = useState(suggestedRange?.to ?? nextChapter);
  const [assisted,setAssisted] = useState(initialDriver === "assisted");
  const scopeId = useId();
  const [issuePolicyMode, setIssuePolicyMode] = useState<"inherit" | "quality_first" | "completion_first">("inherit");
  const [polishChapterTitles, setPolishChapterTitles] = useState(false);
  const [adaptiveWindowStrategy, setAdaptiveWindowStrategy] = useState(false);
  const [characterAgencyDraft, setCharacterAgencyDraft] = useState(false);
  const storyIsEmpty = !story.trim();
  const focusStoryDirection = () => {
    if (settingsDetailsRef.current) settingsDetailsRef.current.open = true;
    requestAnimationFrame(() => {
      storyTextareaRef.current?.focus();
      storyTextareaRef.current?.scrollIntoView?.({ block: "nearest" });
    });
  };
  const [importedWorldId, setImportedWorldId] = useState<string | null>(null);
  const effectiveWorldId = importedWorldId ?? worldId ?? null;
  const [world,setWorld] = useState<"skip"|"reuse"|"generate">(effectiveWorldId ? "reuse" : "skip");
  const [selectedTemplateWorldId, setSelectedTemplateWorldId] = useState("");
  const [confirmOverwriteWorldId, setConfirmOverwriteWorldId] = useState<string | null>(null);
  useEffect(() => {
    if (worldId) {
      setImportedWorldId(null);
      setWorld((prev) => (prev === "skip" ? "reuse" : prev));
    }
  }, [worldId]);
  const model = useLLMStore(), queries = useQueryClient();
  const worldsQuery = useQuery({queryKey: queryKeys.worlds.all, queryFn: getWorldList});
  const worldTemplates = worldsQuery.data?.data ?? [];
  const importWorldMutation = useMutation({
    mutationFn: async (sourceWorldId: string) => importNovelWorldFromLibrary(novelId, { worldId: sourceWorldId }),
    onSuccess: async (_result, sourceWorldId) => {
      setImportedWorldId(sourceWorldId);
      setWorld("reuse");
      setSelectedTemplateWorldId("");
      setConfirmOverwriteWorldId(null);
      await Promise.all([
        queries.invalidateQueries({queryKey: ["directorBookWorkspace", novelId]}),
        queries.invalidateQueries({queryKey: queryKeys.directorNext.summary(novelId)}),
        queries.invalidateQueries({queryKey: queryKeys.directorNext.detail(novelId)}),
      ]);
    },
  });
  const [chapterBudget, setChapterBudget] = useState("");
  const [volumeCount, setVolumeCount] = useState("");
  const validVolumeCount = !volumeCount || (Number.isInteger(Number(volumeCount)) && Number(volumeCount) >= 1 && Number(volumeCount) <= 24);
  const parsedChapterLength = chapterLengthInput.trim() ? Number(chapterLengthInput.trim()) : null;
  const validChapterLength = parsedChapterLength === null || (
    Number.isInteger(parsedChapterLength)
    && parsedChapterLength >= MIN_BOOK_DEFAULT_CHAPTER_LENGTH
    && parsedChapterLength <= MAX_BOOK_DEFAULT_CHAPTER_LENGTH
  );
  const effectiveChapterLengthBudget = resolveLengthBudgetContract(
    validChapterLength && parsedChapterLength !== null ? parsedChapterLength : (defaultChapterLength ?? 2800),
  );
  const budgetSettings = useQuery({queryKey: queryKeys.settings.directorChapterBudget, queryFn: getDirectorChapterBudgetSettings});
  const validBudget = !chapterBudget.trim() || directorChapterTokenLimitSchema.safeParse(Number(chapterBudget)).success;
  const mutation = useMutation({mutationFn: async () => {
    if (!story.trim() || !model.provider || !model.model || !Number.isInteger(count) || count < 1) throw createUiMessageError({key:"directorNext:navigationEnterTheStoryDirectionAndTargetChapterCount",fallback:"请填写故事方向、目标章数并选择模型。"});
    if (production && (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > count)) throw createUiMessageError({key:"directorNext:navigationEnterAValidChapterRangeWithinTheTarget",fallback:"请填写目标章数以内的有效章节范围。"});
    if (!validVolumeCount) throw createUiMessageError({key:"directorNext:navigationUseAnIntegerFrom1To24For",fallback:"固定卷数须为 1–24 之间的整数，或留空由 AI 推荐。"});
    if (!validChapterLength) throw createUiMessageError({key:"directorNext:directorDefaultChapterLengthInvalid",fallback:`每章目标字数须为 ${MIN_BOOK_DEFAULT_CHAPTER_LENGTH} 至 ${MAX_BOOK_DEFAULT_CHAPTER_LENGTH} 之间的整数，或留空沿用当前设置。`,params:{min:MIN_BOOK_DEFAULT_CHAPTER_LENGTH,max:MAX_BOOK_DEFAULT_CHAPTER_LENGTH}});
    if (!validBudget) throw createUiMessageError({key:"directorNext:navigationTheChapterAiLimitMustBeAnInteger",fallback:"单章 AI 用量上限须为 16,001 至 10,000,000 之间的整数。"});
    const experimentalPayload = (adaptiveWindowStrategy || characterAgencyDraft)
      ? {
        ...(adaptiveWindowStrategy ? { adaptiveWindowStrategy: true } : {}),
        ...(characterAgencyDraft ? { characterAgencyDraft: true } : {}),
      }
      : undefined;
    return submitDirectorCommand({type:"open_run",novelId,driver:assisted ? "assisted" : "auto",stepIdsInScope:null,idempotencyKey:createDirectorCommandKey(),
      launchInput:{storyInput:story.trim(),estimatedChapterCount:count,...(parsedChapterLength !== null ? {defaultChapterLength: parsedChapterLength} : {}),...(volumeCount ? {userPreferredVolumeCount:Number(volumeCount)} : {}),worldMode:world,targetMode:"opening",provider:model.provider,model:model.model,temperature:model.temperature,
        issuePolicyMode: issuePolicyMode === "inherit" ? undefined : issuePolicyMode,...(polishChapterTitles ? {polishChapterTitles: true} : {}),...(chapterBudget.trim() ? {chapterTokenLimit:Number(chapterBudget)} : {}),...(production ? {executionRange:{from,to}} : {}),...(experimentalPayload ? {experimental: experimentalPayload} : {})}});
  },onSuccess: async()=>{await Promise.all([queries.invalidateQueries({queryKey:queryKeys.directorNext.summary(novelId)}),queries.invalidateQueries({queryKey:queryKeys.directorNext.detail(novelId)}),queries.invalidateQueries({queryKey:["directorBookWorkspace",novelId]})]);}});
  const [cancellingConflict, setCancellingConflict] = useState(false);
  const [cancelConflictError, setCancelConflictError] = useState<string | null>(null);
  const conflictDetails = mutation.isError ? (mutation.error as ApiHttpError).details as { activeRunId?: unknown } | undefined : undefined;
  const conflictRunId = mutation.isError && (mutation.error as ApiHttpError).status === 409 && typeof conflictDetails?.activeRunId === "string" && conflictDetails.activeRunId.trim()
    ? conflictDetails.activeRunId.trim()
    : null;
  const refreshActiveRun = async () => {
    setCancelConflictError(null);
    mutation.reset();
    await Promise.all([
      queries.invalidateQueries({queryKey: queryKeys.directorNext.summary(novelId)}),
      queries.invalidateQueries({queryKey: queryKeys.directorNext.detail(novelId)}),
      queries.invalidateQueries({queryKey: ["directorBookWorkspace", novelId]}),
    ]);
  };
  const cancelConflictRun = async (runId: string) => {
    setCancellingConflict(true);
    setCancelConflictError(null);
    try {
      await cancelDirectorRunById(runId);
      await refreshActiveRun();
    } catch (error) {
      setCancelConflictError(error instanceof Error ? error.message : uiI18n.t("activeRunCancelFailed", {ns: "directorNext"}));
    } finally {
      setCancellingConflict(false);
    }
  };
  return <section id="director-start" className="grid min-w-0 gap-5">
    {createdFoundation && !dismissedFoundation ? (
      <div role="status" className="space-y-1.5 rounded-xl bg-primary/5 px-3.5 py-3 text-xs">
        <div className="flex items-start justify-between gap-2">
          <p className="font-medium text-foreground">
            {createdFoundation.recommendation.secondaryStoryMode
              ? uiI18n.t("handoff.foundationNoticeTitleWithSecondary", {
                ns: "directorNext",
                genre: uiTextValue(createdFoundation.recommendation.genre.path, "template"),
                primary: uiTextValue(createdFoundation.recommendation.primaryStoryMode.path, "template"),
                secondary: uiTextValue(createdFoundation.recommendation.secondaryStoryMode.path, "template"),
              })
              : uiI18n.t("handoff.foundationNoticeTitle", {
                ns: "directorNext",
                genre: uiTextValue(createdFoundation.recommendation.genre.path, "template"),
                primary: uiTextValue(createdFoundation.recommendation.primaryStoryMode.path, "template"),
              })}
          </p>
          <button
            type="button"
            className="shrink-0 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            onClick={() => {
              setDismissedFoundation(true);
              onDismissFoundation?.();
            }}
          >
            {uiI18n.t("handoff.foundationNoticeDismiss", {ns: "directorNext"})}
          </button>
        </div>
        {createdFoundation.recommendation.summary ? (
          <p className="leading-5 text-muted-foreground">{createdFoundation.recommendation.summary}</p>
        ) : null}
        {createdFoundation.recommendation.caution ? (
          <p className="leading-5 text-muted-foreground">
            {uiI18n.t("handoff.foundationNoticeCaution", {ns: "directorNext", caution: uiTextValue(createdFoundation.recommendation.caution, "template")})}
          </p>
        ) : null}
      </div>
    ) : null}
    {setupSummary ? <DirectorStartSetupSummaryDisclosure summary={setupSummary} /> : null}
    <div className="grid min-w-0 gap-3">
      <h2 className="text-lg font-semibold leading-snug">{uiI18n.t("navigationNextWritingStep", {ns: "directorNext"})}</h2>
      <fieldset className="grid min-w-0 grid-cols-2 gap-1 rounded-xl bg-muted p-1">
        <legend className="sr-only">{uiI18n.t("navigationChooseWhatToCreate", {ns: "directorNext"})}</legend>
        {[{label: uiI18n.t("navigationWriteChapterManuscripts", {ns:"directorNext"}), writeChapters: true, icon: BookOpenText}, {label: uiI18n.t("navigationPlanOnly", {ns:"directorNext"}), writeChapters: false, icon: ListTree}].map(({label, writeChapters, icon: Icon}) =>
          <label key={String(writeChapters)} className="min-w-0 cursor-pointer">
            <input type="radio" className="peer sr-only" name={scopeId} checked={production === writeChapters} onChange={()=>setProduction(writeChapters)} />
            <span className="flex min-h-10 items-center justify-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted-foreground hover:text-foreground peer-checked:bg-background peer-checked:font-semibold peer-checked:text-foreground peer-checked:ring-1 peer-checked:ring-inset peer-checked:ring-border peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
              <Icon className="size-4 shrink-0" aria-hidden="true"/>{label}
            </span>
          </label>
        )}
      </fieldset>
      <p className="text-sm leading-6 text-muted-foreground">{production ? uiI18n.t("navigationAiWillCompleteThePlanningAndWriteThe", {ns: "directorNext"}) : uiI18n.t("navigationAiWillCompleteThisBookSWritingPlan", {ns: "directorNext"})}</p>
    </div>
    {production && <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
      <StartField label={uiI18n.t("startChapter", {ns: "directorNext"})}><Input className="director-start-control tabular-nums" type="number" min={1} max={count} value={from} onChange={e=>setFrom(Number(e.target.value))}/></StartField>
      <ArrowRight className="mb-3 size-4 text-muted-foreground" aria-hidden="true" />
      <StartField label={uiI18n.t("endChapter", {ns: "directorNext"})}><Input className="director-start-control tabular-nums" type="number" min={from} max={count} value={to} onChange={e=>setTo(Number(e.target.value))}/></StartField>
    </div>}
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
      <span className="grid gap-1 text-sm font-medium">{uiI18n.t("confirmPerStage", {ns: "directorNext"})}<span className="text-xs font-normal leading-5 text-muted-foreground">{assisted ? uiI18n.t("navigationEachStageContinuesAfterYourConfirmation", {ns: "directorNext"}) : uiI18n.t("navigationAiWillProceedAutomaticallyWithinTheSelectedScope", {ns: "directorNext"})}</span></span>
      <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={assisted} onChange={e=>setAssisted(e.target.checked)}/>
    </label>
    <div className="border-y border-border/60">
      <PanelDisclosure detailsRef={settingsDetailsRef} title={uiI18n.t("navigationMoreWritingSettings", {ns: "directorNext"})} icon={Settings2} value={model.model || uiI18n.t("navigationChooseAModel", {ns:"directorNext"})}>
        <div className="director-start-settings grid min-w-0 gap-6 rounded-xl bg-muted/50 py-5">
          <section className="grid min-w-0 gap-4">
            <h3 className="text-base font-semibold leading-6">{uiI18n.t("navigationBookSettings", {ns: "directorNext"})}</h3>
            <div className="grid min-w-0 gap-1.5">
              <StartField label={uiI18n.t("storyDirection", {ns: "directorNext"})}>
                <textarea ref={storyTextareaRef} className="director-start-control min-h-32 resize-y py-2.5 leading-6" rows={5}
                  aria-invalid={storyIsEmpty}
                  value={story} onChange={e=>setStory(e.target.value)} placeholder={uiI18n.t("storyDirectionPlaceholder", {ns: "directorNext"})} />
              </StartField>
              {initialStoryFromAutoDraft && !storyIsEmpty ? (
                <p className="director-start-hint">{uiI18n.t("handoff.autoDraftNotice", {ns: "directorNext"})}</p>
              ) : null}
              {storyIsEmpty ? (
                <p className="text-xs leading-5 text-destructive">{uiI18n.t("handoff.emptyStoryGuard", {ns: "directorNext"})}</p>
              ) : null}
            </div>
            <div className="director-start-pair">
              <StartField label={uiI18n.t("targetChapterCount", {ns: "directorNext"})}>
                <Input className="director-start-control tabular-nums" type="number" min={1} value={count} onChange={e=>setCount(Number(e.target.value))}/>
              </StartField>
              <div className="grid min-w-0 gap-2">
                <StartField label={uiI18n.t("navigationFixedVolumeCount", {ns: "directorNext"})} qualifier={uiI18n.t("navigationOptional", {ns:"directorNext"})}>
                  <Input className="director-start-control tabular-nums" type="number" min={1} max={24} step={1} value={volumeCount}
                    placeholder={uiI18n.t("leaveBlankForAiRecommendation", {ns: "directorNext"})} aria-invalid={!validVolumeCount} aria-describedby={`${scopeId}-volumes`} onChange={event=>setVolumeCount(event.target.value)}/>
                </StartField>
                <p id={`${scopeId}-volumes`} className={validVolumeCount ? "director-start-hint" : "text-xs leading-5 text-destructive"}>
                  {validVolumeCount ? uiI18n.t("navigationChoose124VolumesTheExistingVolumeStructure", {ns: "directorNext"}) : uiI18n.t("navigationEnterAnIntegerFrom1To24Or", {ns: "directorNext"})}
                </p>
              </div>
            </div>
            <div className="grid min-w-0 gap-2">
              <StartField label={uiI18n.t("directorDefaultChapterLength", {ns: "directorNext"})} qualifier={uiI18n.t("directorDefaultChapterLengthQualifier", {ns: "directorNext"})}>
                <Input className="director-start-control tabular-nums" type="number" min={MIN_BOOK_DEFAULT_CHAPTER_LENGTH} max={MAX_BOOK_DEFAULT_CHAPTER_LENGTH} step={200}
                  value={chapterLengthInput} placeholder={uiI18n.t("directorDefaultChapterLengthPlaceholder", {ns: "directorNext", length: formatNumber(defaultChapterLength ?? 2800)})}
                  aria-invalid={!validChapterLength} aria-describedby={`${scopeId}-chapter-length`} onChange={event=>setChapterLengthInput(event.target.value)}/>
              </StartField>
              <p id={`${scopeId}-chapter-length`} className={validChapterLength ? "director-start-hint" : "text-xs leading-5 text-destructive"}>
                {validChapterLength && effectiveChapterLengthBudget
                  ? uiI18n.t("directorDefaultChapterLengthHint", {ns: "directorNext", min: formatNumber(effectiveChapterLengthBudget.softMinWordCount), max: formatNumber(effectiveChapterLengthBudget.softMaxWordCount)})
                  : uiI18n.t("directorDefaultChapterLengthInvalid", {ns: "directorNext", min: MIN_BOOK_DEFAULT_CHAPTER_LENGTH, max: MAX_BOOK_DEFAULT_CHAPTER_LENGTH})}
              </p>
            </div>
            <StartField label={uiI18n.t("storyWorldSetting", {ns: "directorNext"})}>
              <Select value={world} onValueChange={value => setWorld(value as typeof world)}>
                <SelectTrigger className="director-start-control" aria-label={uiI18n.t("storyWorldSetting", {ns: "directorNext"})}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="skip">{uiI18n.t("noSeparateStoryWorld", {ns: "directorNext"})}</SelectItem>
                  {effectiveWorldId ? <SelectItem value="reuse">{uiI18n.t("useLinkedStoryWorld", {ns: "directorNext"})}</SelectItem> : null}
                  <SelectItem value="generate">{uiI18n.t("aiPrepareStoryWorld", {ns: "directorNext"})}</SelectItem>
                </SelectContent>
              </Select>
            </StartField>
            {worldTemplates.length > 0 ? (
              <div className="grid min-w-0 gap-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {uiI18n.t("importWorldTemplateLabel", {ns: "directorNext"})}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[180px] flex-1">
                    <Select
                      value={selectedTemplateWorldId}
                      onValueChange={(value) => {
                        setSelectedTemplateWorldId(value);
                        setConfirmOverwriteWorldId(null);
                      }}
                    >
                      <SelectTrigger className="director-start-control" aria-label={uiI18n.t("importWorldTemplateLabel", {ns: "directorNext"})}>
                        <SelectValue placeholder={uiI18n.t("importWorldTemplatePlaceholder", {ns: "directorNext"})} />
                      </SelectTrigger>
                      <SelectContent>
                        {worldTemplates.map((item) => (
                          <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!selectedTemplateWorldId || importWorldMutation.isPending || mutation.isPending}
                    onClick={() => {
                      if (!selectedTemplateWorldId) return;
                      if (effectiveWorldId) {
                        setConfirmOverwriteWorldId(selectedTemplateWorldId);
                        return;
                      }
                      importWorldMutation.mutate(selectedTemplateWorldId);
                    }}
                  >
                    {importWorldMutation.isPending
                      ? uiI18n.t("importingWorldTemplate", {ns: "directorNext"})
                      : uiI18n.t("importWorldTemplateAction", {ns: "directorNext"})}
                  </Button>
                </div>
                {confirmOverwriteWorldId ? (
                  <div role="alert" className="space-y-2 rounded-lg border border-amber-300/70 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
                    <p>{uiI18n.t("importWorldOverwriteWarning", {ns: "directorNext"})}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={importWorldMutation.isPending || mutation.isPending}
                        onClick={() => importWorldMutation.mutate(confirmOverwriteWorldId)}
                      >
                        {importWorldMutation.isPending
                          ? uiI18n.t("importingWorldTemplate", {ns: "directorNext"})
                          : uiI18n.t("importWorldOverwriteConfirm", {ns: "directorNext"})}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={importWorldMutation.isPending}
                        onClick={() => setConfirmOverwriteWorldId(null)}
                      >
                        {uiI18n.t("importWorldOverwriteCancel", {ns: "directorNext"})}
                      </Button>
                    </div>
                  </div>
                ) : null}
                <p className="director-start-hint">
                  {uiI18n.t("importWorldTemplateHint", {ns: "directorNext"})}
                </p>
                {importWorldMutation.isError ? (
                  <p role="alert" className="text-xs text-destructive">
                    {importWorldMutation.error instanceof Error ? importWorldMutation.error.message : String(importWorldMutation.error)}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
          <section className="grid min-w-0 gap-4 border-t border-border pt-5">
            <h3 className="text-base font-semibold leading-6">{uiI18n.t("navigationGenerationOptions", {ns: "directorNext"})}</h3>
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium leading-5">{uiI18n.t("navigationWritingModel", {ns: "directorNext"})}</legend>
              <LLMSelector compact showBadge={false} className="director-start-model" />
            </fieldset>
            <div className="grid gap-2">
              <StartField label={uiI18n.t("navigationAiTokenLimitPerChapter", {ns: "directorNext"})} qualifier="Tokens">
                <Input className="director-start-control tabular-nums" type="number" min={16001} max={MAX_DIRECTOR_CHAPTER_TOKEN_LIMIT} step={1}
                  value={chapterBudget} placeholder={budgetSettings.data?.data ? uiI18n.t("useGlobalSettingValue", {ns: "directorNext", value1: uiTextValue((formatNumber(budgetSettings.data.data.tokenLimit)), "template")}) : uiI18n.t("leaveBlankForGlobal", {ns: "directorNext"})}
                  aria-invalid={!validBudget} aria-describedby={`${scopeId}-budget`} onChange={event=>setChapterBudget(event.target.value)}/>
              </StartField>
              <p id={`${scopeId}-budget`} className={validBudget ? "director-start-hint" : "text-xs leading-5 text-destructive"}>
                {validBudget ? uiI18n.t("navigationWithTheSystemDefaultEachChapterCanReceive", {ns: "directorNext"}) : uiI18n.t("invalidBudgetRange", {ns: "directorNext"})}
              </p>
            </div>
            <StartField label={uiI18n.t("navigationQualityHandlingForThisRun", {ns: "directorNext"})}>
              <Select value={issuePolicyMode} onValueChange={value => setIssuePolicyMode(value as typeof issuePolicyMode)}>
                <SelectTrigger className="director-start-control" aria-label={uiI18n.t("navigationQualityHandlingForThisRun", {ns: "directorNext"})}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="inherit">{uiI18n.t("navigationUseThisBookSIssuePolicy", {ns: "directorNext"})}</SelectItem>
                  <SelectItem value="quality_first">{uiI18n.t("navigationAskMeToReviewQualityIssues", {ns: "directorNext"})}</SelectItem>
                  <SelectItem value="completion_first">{uiI18n.t("navigationRecordRemindersAndContinue", {ns: "directorNext"})}</SelectItem>
                </SelectContent>
              </Select>
            </StartField>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 pt-1">
              <span className="grid gap-1 text-sm font-medium">
                {uiI18n.t("navigationPolishChapterTitles", {ns: "directorNext"})}
                <span className="text-xs font-normal leading-5 text-muted-foreground">
                  {uiI18n.t("navigationPolishChapterTitlesHint", {ns: "directorNext"})}
                </span>
              </span>
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-primary"
                checked={polishChapterTitles}
                onChange={event => setPolishChapterTitles(event.target.checked)}
              />
            </label>
            <details className="rounded-lg bg-background/60 px-3 py-2" data-testid="director-experimental-options">
              <summary className="cursor-pointer select-none text-xs font-medium text-muted-foreground hover:text-foreground">
                {uiI18n.t("experimental.sectionTitle", {ns: "directorNext"})}
              </summary>
              <div className="mt-3 grid gap-3">
                <p className="text-xs leading-5 text-muted-foreground">
                  {uiI18n.t("experimental.sectionHint", {ns: "directorNext"})}
                </p>
                <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4">
                  <span className="grid gap-0.5 text-sm font-medium">
                    {uiI18n.t("experimental.adaptiveWindowLabel", {ns: "directorNext"})}
                    <span className="text-xs font-normal leading-5 text-muted-foreground">
                      {uiI18n.t("experimental.adaptiveWindowHint", {ns: "directorNext"})}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    data-experimental-switch="adaptiveWindowStrategy"
                    className="size-4 shrink-0 accent-primary"
                    checked={adaptiveWindowStrategy}
                    onChange={event => setAdaptiveWindowStrategy(event.target.checked)}
                  />
                </label>
                <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4">
                  <span className="grid gap-0.5 text-sm font-medium">
                    {uiI18n.t("experimental.characterAgencyLabel", {ns: "directorNext"})}
                    <span className="text-xs font-normal leading-5 text-muted-foreground">
                      {uiI18n.t("experimental.characterAgencyHint", {ns: "directorNext"})}
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    data-experimental-switch="characterAgencyDraft"
                    className="size-4 shrink-0 accent-primary"
                    checked={characterAgencyDraft}
                    onChange={event => setCharacterAgencyDraft(event.target.checked)}
                  />
                </label>
              </div>
            </details>
          </section>
        </div>
      </PanelDisclosure>
    </div>
    {initialStoryFromAutoDraft && !storyIsEmpty ? (
      <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("handoff.autoDraftFirstScreenHint", {ns: "directorNext"})}</p>
    ) : null}
    {storyIsEmpty ? (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-foreground">
        <span>{uiI18n.t("handoff.emptyStoryGuard", {ns: "directorNext"})}</span>
        <Button type="button" size="sm" variant="outline" onClick={focusStoryDirection}>
          {uiI18n.t("handoff.emptyStoryJumpAction", {ns: "directorNext"})}
        </Button>
      </div>
    ) : null}
    <Button className="h-auto min-h-11 w-full gap-2 whitespace-normal rounded-lg font-semibold" disabled={mutation.isPending || importWorldMutation.isPending || !validBudget || !validVolumeCount || !validChapterLength} onClick={() => { if (!importWorldMutation.isPending) mutation.mutate(); }}>
      {mutation.isPending ? uiI18n.t("submitting_189310", {ns: "directorNext"}) : production ? uiI18n.t("submitAndGenerateChapters", {ns: "directorNext", from: uiTextValue((from), "template"), to: uiTextValue((to), "template")}) : uiI18n.t("submitAndCompletePlanning", {ns: "directorNext"})}
      {!mutation.isPending && <ArrowRight className="size-4 shrink-0" aria-hidden="true" />}
    </Button>
    {mutation.isError && (
      <div role="alert" className={conflictRunId ? "space-y-3 rounded-lg border border-destructive/25 bg-destructive/[0.04] p-3.5 text-sm" : "text-sm text-destructive"}>
        <p className="text-destructive">{mutation.error.message}</p>
        {conflictRunId ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={cancellingConflict}
              onClick={() => void refreshActiveRun()}
            >
              {uiI18n.t("activeRunViewAction", {ns: "directorNext"})}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={cancellingConflict}
              onClick={() => void cancelConflictRun(conflictRunId)}
            >
              {cancellingConflict
                ? uiI18n.t("activeRunCancellingAction", {ns: "directorNext"})
                : uiI18n.t("activeRunCancelAction", {ns: "directorNext"})}
            </Button>
          </div>
        ) : null}
        {cancelConflictError ? (
          <p className="text-xs text-destructive">{cancelConflictError}</p>
        ) : null}
      </div>
    )}
  </section>;
}
