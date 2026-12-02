import { getBookAnalysis } from "@/api/bookAnalysis";
import { ShortStoryReferenceSummary } from "@/components/creation/ShortStoryReferenceSummary";
import { isReadableBookAnalysisSection } from "@/pages/bookAnalysis/bookAnalysisWorkspaceViewModel";
import { BOOK_ANALYSIS_SECTIONS, type BookAnalysisSectionKey } from "@ai-novel/shared/types/bookAnalysis";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, Check, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type {
  CreationDirection,
  NarrativeForm,
} from "@ai-novel/shared/types/creationStudio";
import type { WritingPlatform, WritingPlatformPreference } from "@ai-novel/shared/types/writingPlatform";
import {
  confirmCreationDirection,
  getCreationStudioTask,
  interpretCreationIdea,
  regenerateCreationDirections,
} from "@/api/creationStudio";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { useCreationSetup } from "@/components/onboarding/CreationSetupContext";
import { WorkspaceReadError } from "@/components/onboarding/WorkspaceReadError";

function normalizeTarget(form: NarrativeForm, value: number): number {
  if (form === "short_story") return Math.max(3000, Math.min(30000, Math.round(value)));
  return Math.max(50000, Math.min(3_000_000, Math.round(value)));
}

export default function CreationStudioPage() {
  const [params] = useSearchParams();
  return <CreationStudioWorkspace key={params.get("taskId")?.trim() || "new"} />;
}

function CreationStudioWorkspace() {
  const navigate = useNavigate();
  const { requireCreationSetup, openModelSettings } = useCreationSetup();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const taskId = searchParams.get("taskId")?.trim() ?? "";
  const shortStoryEntry = searchParams.get("form") === "short_story";
  const longNovelEntry = searchParams.get("form") === "long_novel";
  const [referenceGoal, setReferenceGoal] = useState("借鉴结构、节奏与写法，创作新的完整短篇");
  const [referenceSections, setReferenceSections] = useState<BookAnalysisSectionKey[]>([]);
  const [idea, setIdea] = useState("");
  const [selectedDirectionId, setSelectedDirectionId] = useState("");
  const [narrativeForm, setNarrativeForm] = useState<NarrativeForm>(longNovelEntry ? "long_novel" : "short_story");
  const [targetWordCount, setTargetWordCount] = useState(longNovelEntry ? 200000 : 8000);
  const [confirmedBaseline, setConfirmedBaseline] = useState("");
  const [initialPlatformPreference, setInitialPlatformPreference] = useState<WritingPlatformPreference>("ai_recommend");
  const [writingPlatform, setWritingPlatform] = useState<WritingPlatform>("fanqie_free");

  const taskQuery = useQuery({
    queryKey: ["creation-studio", taskId],
    queryFn: () => getCreationStudioTask(taskId),
    enabled: Boolean(taskId),
    refetchInterval: (query) => {
      const status = query.state.data?.data?.status;
      return status === "queued" || status === "running" ? 1500 : false;
    },
    retry: false,
  });
  const task = taskQuery.data?.data ?? null;
  const [retryClock, setRetryClock] = useState(Date.now);
  const retryAt = task?.diagnostic?.retryAt;
  const retryWaiting = Boolean(retryAt && Date.parse(retryAt) > retryClock);
  useEffect(() => {
    if (!retryWaiting) return;
    const timer = window.setTimeout(() => setRetryClock(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [retryWaiting, retryClock]);
  const interpretation = task?.interpretation ?? null;
  const referenceAnalysisId = searchParams.get("bookAnalysisId") ?? task?.referenceSelection?.analysisId ?? "";
  const referenceDocumentId = searchParams.get("sourceDocumentId") ?? task?.referenceSelection?.documentId ?? "";
  const referenceRequested = Boolean(referenceAnalysisId || referenceDocumentId || task?.reference);
  const referenceQuery = useQuery({ queryKey: ["short-story-reference", referenceAnalysisId],
    queryFn: () => getBookAnalysis(referenceAnalysisId), enabled: Boolean(referenceAnalysisId && !interpretation), retry: false });
  const sourceAnalysis = referenceQuery.data?.data;
  const availableReferenceSections = sourceAnalysis?.sections.filter((section) =>
    (section.status === "succeeded" || section.frozen) && isReadableBookAnalysisSection(section)
  ) ?? [];
  const referenceUnavailable = referenceRequested && !interpretation && (!sourceAnalysis || sourceAnalysis.documentId !== referenceDocumentId || sourceAnalysis.status !== "succeeded");
  const referenceSelectionReady = !referenceRequested || (!referenceUnavailable && Boolean(referenceGoal.trim()) && referenceSections.length > 0);
  const canGenerateWithoutIdea = referenceRequested && referenceSelectionReady;
  useEffect(() => {
    if (!sourceAnalysis) return;
    const availableKeys = new Set(availableReferenceSections.map((section) => section.sectionKey));
    const selectedKeys = task?.referenceSelection?.sectionKeys ?? availableReferenceSections.map((section) => section.sectionKey);
    setReferenceSections(selectedKeys.filter((key) => availableKeys.has(key)));
  }, [sourceAnalysis]);
  useEffect(() => {
    if (task?.referenceSelection) setReferenceGoal(task.referenceSelection.goal);
  }, [task?.taskId, task?.referenceSelection?.goal]);

  useEffect(() => {
    if (!task) return;
    setIdea((current) => current || task.idea);
    if (!interpretation) return;
    setNarrativeForm(interpretation.recommendedNarrativeForm);
    setTargetWordCount(interpretation.recommendedTargetWordCount);
    setSelectedDirectionId((current) => current || interpretation.directions[0].id);
    setWritingPlatform(interpretation.recommendedWritingPlatform);
    setConfirmedBaseline(`${interpretation.recommendedNarrativeForm}:${interpretation.recommendedTargetWordCount}:${interpretation.recommendedWritingPlatform}`);
  }, [task?.taskId, interpretation]);

  const currentScaleKey = `${narrativeForm}:${targetWordCount}:${writingPlatform}`;
  const scaleNeedsRefresh = Boolean(interpretation && confirmedBaseline && currentScaleKey !== confirmedBaseline);
  const selectedDirection = useMemo(
    () => interpretation?.directions.find((direction) => direction.id === selectedDirectionId) ?? null,
    [interpretation, selectedDirectionId],
  );

  const interpretMutation = useMutation({
    mutationFn: () => taskId ? regenerateCreationDirections(taskId, {
      ...(referenceRequested ? {reference:{analysisId:referenceAnalysisId,documentId:referenceDocumentId,sectionKeys:referenceSections,goal:referenceGoal.trim()}} : {}),
      narrativeForm: referenceRequested || shortStoryEntry ? "short_story" : narrativeForm,
      targetWordCount, writingPlatformPreference: initialPlatformPreference,
    }) : interpretCreationIdea({
      ...(referenceRequested ? {reference:{analysisId:referenceAnalysisId,documentId:referenceDocumentId,sectionKeys:referenceSections,goal:referenceGoal.trim()}} : {}),
      idea: idea.trim(),
      preferredNarrativeForm: shortStoryEntry ? "short_story" : undefined,
      ...(longNovelEntry ? {preferredNarrativeForm: "long_novel" as const} : {}),
      writingPlatformPreference: initialPlatformPreference,
    }),
    onSuccess: (response) => {
      const created = response.data;
      if (!created) return;
      queryClient.setQueryData(["creation-studio", created.taskId], response);
      setSearchParams({ taskId: created.taskId, ...(referenceRequested || shortStoryEntry ? {form:"short_story"} : longNovelEntry ? {form:"long_novel"} : {}) }, { replace: true });
      if (created.status === "failed") { toast.error(created.diagnostic?.message ?? created.error ?? "创作方向未完成，请查看失败信息后继续。"); return; }
      toast.success("AI 已整理好两个可选方向。");
    },
    onError: async (error) => {
      if (taskId) await queryClient.invalidateQueries({ queryKey: ["creation-studio", taskId] });
      toast.error(error instanceof Error ? error.message : "暂时无法理解这个想法，请重试。");
    },
  });

  const regenerateMutation = useMutation({
    mutationFn: () => regenerateCreationDirections(taskId, {
      narrativeForm,
      targetWordCount: normalizeTarget(narrativeForm, targetWordCount),
      writingPlatformPreference: writingPlatform,
      feedback: "请按我调整后的作品规模与目标平台重新适配两个方向。",
    }),
    onSuccess: async (response) => {
      setConfirmedBaseline(`${narrativeForm}:${normalizeTarget(narrativeForm, targetWordCount)}:${writingPlatform}`);
      setSelectedDirectionId(response.data?.interpretation?.directions[0].id ?? "");
      await queryClient.invalidateQueries({ queryKey: ["creation-studio", taskId] });
      toast.success("方向已按新的作品规模更新。");
    },
    onError: async (error) => { await queryClient.invalidateQueries({queryKey:["creation-studio",taskId]}); toast.error(error instanceof Error ? error.message : "更新方向失败。"); },
  });

  const confirmMutation = useMutation({
    mutationFn: () => {
      if (!selectedDirection) throw new Error("请先选择一个方向。");
      return confirmCreationDirection(taskId, {
        directionId: selectedDirection.id,
        narrativeForm,
        targetWordCount: normalizeTarget(narrativeForm, targetWordCount),
        idempotencyKey: `creation:${taskId}:${selectedDirection.id}`,
        writingPlatform,
      });
    },
    onSuccess: (response) => {
      if (response.data?.resumeRoute) navigate(response.data.resumeRoute);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "开始创作失败。"),
  });

  if (taskId && taskQuery.isPending) {
    return <CenteredStatus label="正在恢复你的创作想法…" />;
  }
  if (taskId && !task) {
    return <WorkspaceReadError resource="创作任务" error={taskQuery.error} retrying={taskQuery.isFetching}
      onRetry={() => void taskQuery.refetch()} />;
  }

  const generateDirections = () => { if (requireCreationSetup()) interpretMutation.mutate(); };
  const updateDirections = () => { if (requireCreationSetup()) regenerateMutation.mutate(); };
  const confirmDirection = () => { if (requireCreationSetup()) confirmMutation.mutate(); };
  const generationError = interpretMutation.error ?? regenerateMutation.error ?? confirmMutation.error;
  const generatingTask = task?.status === "queued" || task?.status === "running";
  if (task?.novelId) {
    return (
      <section className="mx-auto max-w-lg space-y-4 py-16 text-center">
        <h1 className="text-xl font-semibold">继续这部作品</h1>
        <p className="text-sm text-muted-foreground">故事方向已确认，可以前往作品查看写作进度与正文。</p>
        <Button asChild><Link to={task.resumeRoute}>打开作品</Link></Button>
      </section>
    );
  }

  return (
    <div className="w-full space-y-10 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
      <div className="flex w-full flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-3 text-muted-foreground hover:text-foreground">
          <Link to="/novels"><ArrowLeft className="mr-2 h-4 w-4" />返回作品列表</Link>
        </Button>
        <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
          <Link to="/novels/create">
            完整设置
            <ArrowUpRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      <section className="w-full pt-3 sm:pt-8">
        <div className="text-[11px] font-medium uppercase tracking-[0.24em] text-muted-foreground">
          {shortStoryEntry ? "短篇创作 · 3,000—30,000 字" : "AI 创作工作室"}
        </div>
        <h1 className="mt-4 max-w-3xl text-4xl font-semibold leading-[1.08] tracking-[-0.045em] text-foreground sm:text-5xl lg:text-[3.5rem]">
          {shortStoryEntry ? "从一个念头，抵达完整短篇" : "从一个念头，抵达完整作品"}
        </h1>
        <p className="mt-5 max-w-2xl text-sm leading-7 text-muted-foreground sm:text-base">
          {shortStoryEntry
            ? "写下一段画面、一个人物，或者某种很想表达的情绪。AI 会把它整理成两个清晰方向，确认后直接写成完整作品。"
            : "不必先理解结构和规划。写下最想表达的部分，AI 会整理作品规模和两个清晰方向。"}
        </p>
      </section>

      {task?.status === "failed" || generationError ? <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm" role="status">
        <p>{task?.diagnostic?.message ?? task?.error ?? generationError?.message ?? "方向生成未完成，可以从本页继续。"}</p>
        {task?.diagnostic ? <p className="mt-2 text-xs text-muted-foreground">诊断标识：{task.diagnostic.id} · 本次尝试 {task.diagnostic.attempts} 次 · {task.diagnostic.model ?? "模型未知"}</p> : null}
        {retryWaiting && retryAt ? <p className="mt-2 text-xs text-muted-foreground">可在 {new Date(retryAt).toLocaleTimeString()} 后继续。</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {interpretation && task?.status === "failed" ? <Button variant="outline" onClick={updateDirections} disabled={regenerateMutation.isPending || retryWaiting}>重新整理方向</Button> : null}
          <Button variant="ghost" onClick={openModelSettings}>检查模型设置</Button>
        </div>
      </div> : null}
      {task?.reference ? <div className="space-y-3"><ShortStoryReferenceSummary reference={task.reference} confirmed={Boolean(task.novelId)} />
        {task.reference.sourceState !== "available" && !task.novelId ? <Button variant="outline" onClick={updateDirections} disabled={regenerateMutation.isPending || retryWaiting}>重新读取参考并生成方向</Button> : null}
      </div> : referenceRequested ? <section className="space-y-3 rounded-xl bg-muted/30 p-4" aria-label="参考创作设置">
        <p className="text-sm font-medium">参考小说：{sourceAnalysis?.documentTitle ?? "正在读取参考来源…"}</p>
        {referenceUnavailable && !referenceQuery.isLoading ? <p className="text-sm text-destructive">参考来源不可用或尚未完成分析，请返回参考小说入口重新选择。</p> : null}
        <label className="block text-sm">希望借鉴什么<Input className="mt-2" value={referenceGoal} maxLength={4000} onChange={(event) => setReferenceGoal(event.target.value)} /></label>
        <div className="flex flex-wrap gap-4 text-sm" aria-label="选择拆书结论">{availableReferenceSections.map((section) => <label className="flex items-center gap-2" key={section.sectionKey}>
          <input type="checkbox" checked={referenceSections.includes(section.sectionKey)} onChange={(event) => setReferenceSections((keys) => event.target.checked ? [...keys,section.sectionKey] : keys.filter((key) => key !== section.sectionKey))} />
          {BOOK_ANALYSIS_SECTIONS.find((item) => item.key === section.sectionKey)?.title ?? section.title}
        </label>)}</div>
      </section> : null}
      {!interpretation ? (
        <section
          aria-labelledby="creation-idea-heading"
          className="mx-auto w-full max-w-4xl rounded-2xl bg-muted/20 p-3 shadow-[0_14px_44px_rgba(15,23,42,0.06)] transition focus-within:bg-background focus-within:ring-2 focus-within:ring-primary/30 sm:p-4"
        >
          <div className="flex items-start justify-between gap-4 px-1 pt-1">
            <div>
              <div className="text-xs font-medium text-muted-foreground">01 · 起点</div>
              <h2 id="creation-idea-heading" className="mt-2 text-xl font-semibold tracking-[-0.02em]">
                故事从哪里开始？
              </h2>
            </div>
            {idea ? (
              <span className="pt-1 text-xs tabular-nums text-muted-foreground">
                {idea.length.toLocaleString()} / 12,000
              </span>
            ) : null}
          </div>
          <textarea
            value={idea}
            readOnly={Boolean(taskId)}
            onChange={(event) => setIdea(event.target.value)}
            placeholder={referenceRequested
              ? "可留空，AI 会按参考目标创作原创短篇；也可补充新人物或冲突……"
              : "例如：一个总能听见谎言的女孩，遇见了唯一无法判断真假的人……"}
            aria-label={shortStoryEntry ? "写下短篇故事想法" : "写下故事想法"}
            className="mt-5 min-h-[180px] w-full resize-none bg-transparent px-1 py-1 text-base leading-7 text-foreground outline-none placeholder:text-muted-foreground/60 sm:text-lg sm:leading-8"
            maxLength={12000}
            autoFocus
          />
          <div className="flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
              <span className="shrink-0">目标平台</span>
              <Select
                value={initialPlatformPreference}
                onValueChange={(value) => setInitialPlatformPreference(value as WritingPlatformPreference)}
              >
                <SelectTrigger aria-label="选择目标平台" className="h-9 min-w-[11rem] rounded-md px-2.5 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ai_recommend">让 AI 推荐</SelectItem>
                  <SelectItem value="fanqie_free">番茄免费网文</SelectItem>
                  {!shortStoryEntry ? <SelectItem value="qidian_male">起点男频</SelectItem> : null}
                  {!shortStoryEntry ? <SelectItem value="jinjiang_female">晋江女频</SelectItem> : null}
                  <SelectItem value="zhihu_story">知乎短故事</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="text-xs leading-5 text-muted-foreground">{referenceRequested ? "可不填脑洞，AI 会按参考目标生成原创短篇方向。" : "人物、画面、冲突，写下任何一个就够了。"}</span>
              <Button
                size="lg"
                className="h-11 rounded-full px-6 shadow-none"
                onClick={generateDirections}
                disabled={(!idea.trim() && !canGenerateWithoutIdea) || interpretMutation.isPending || generatingTask || retryWaiting || !referenceSelectionReady}
              >
                {interpretMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                {generatingTask ? "正在生成创作方向…" : taskId || interpretMutation.isError ? "重新生成创作方向" : "生成创作方向"}
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-6">
          <Card className="border-border/70 bg-muted/20">
            <CardContent className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_18rem]">
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-primary">AI 对作品的理解</div>
                <p className="mt-2 text-sm leading-7 text-foreground">{interpretation.understanding}</p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{interpretation.recommendationReason}</p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">平台建议：{interpretation.writingPlatformReason}</p>
                {interpretation.productionFoundation ? (
                  <div className="mt-4 border-t border-border/60 pt-3">
                    <div className="text-xs text-muted-foreground">AI 建议的创作底座</div>
                    <div className="mt-1 text-sm font-medium text-foreground">
                      {interpretation.productionFoundation.genre.path}
                      <span className="mx-2 text-muted-foreground">×</span>
                      {interpretation.productionFoundation.primaryStoryMode.path}
                      {interpretation.productionFoundation.secondaryStoryMode
                        ? ` + ${interpretation.productionFoundation.secondaryStoryMode.path}`
                        : ""}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {interpretation.productionFoundation.summary}
                    </p>
                  </div>
                ) : null}
              </div>
              <ScaleControls
                shortOnly={referenceRequested}
                narrativeForm={narrativeForm}
                targetWordCount={targetWordCount}
                onFormChange={(form) => {
                  setNarrativeForm(form);
                  setTargetWordCount(form === "short_story" ? 8000 : 200000);
                  setWritingPlatform("fanqie_free");
                }}
                onTargetChange={setTargetWordCount}
                writingPlatform={writingPlatform}
                onPlatformChange={setWritingPlatform}
              />
            </CardContent>
          </Card>

          {scaleNeedsRefresh ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/60 bg-amber-50/50 px-4 py-3 dark:bg-amber-950/10">
              <p className="text-sm text-muted-foreground">作品规模或目标平台变了，先让 AI 重新适配方向。</p>
              <Button
                variant="outline"
                onClick={updateDirections}
                disabled={regenerateMutation.isPending}
              >
                <RefreshCw className={cn("mr-2 h-4 w-4", regenerateMutation.isPending && "animate-spin")} />
                按新规模更新方向
              </Button>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            {interpretation.directions.map((direction) => (
              <DirectionCard
                key={direction.id}
                direction={direction}
                selected={direction.id === selectedDirectionId}
                onSelect={() => setSelectedDirectionId(direction.id)}
              />
            ))}
          </div>

          <div className="sticky bottom-3 z-10 flex flex-col gap-3 rounded-2xl border bg-background/95 p-4 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-sm font-medium">{selectedDirection ? `将以《${selectedDirection.title}》开始` : "请选择一个方向"}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {narrativeForm === "short_story" ? "会直接生成一篇连续完整的短篇作品。" : "会交给长篇自动导演继续完成整书准备。"}
              </div>
            </div>
            <Button
              size="lg"
              onClick={confirmDirection}
              disabled={!selectedDirection || scaleNeedsRefresh || confirmMutation.isPending || task?.status === "failed" || Boolean(task?.reference && task.reference.sourceState !== "available")}
            >
              {confirmMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
              确认这个方向并开始
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function DirectionCard(props: {
  direction: CreationDirection;
  selected: boolean;
  onSelect: () => void;
}) {
  const direction = props.direction;
  return (
    <button type="button" className="h-full text-left" onClick={props.onSelect} aria-pressed={props.selected}>
      <Card className={cn(
        "h-full transition hover:border-primary/50 hover:shadow-sm",
        props.selected && "border-primary ring-2 ring-primary/15",
      )}>
        <CardContent className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-xl font-semibold">{direction.title}</h2>
            <span className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
              props.selected ? "border-primary bg-primary text-primary-foreground" : "border-border",
            )}>
              {props.selected ? <Check className="h-3.5 w-3.5" /> : null}
            </span>
          </div>
          <p className="text-sm leading-7 text-foreground">{direction.premise}</p>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <DirectionFact label="核心体验" value={direction.coreExperience} />
            <DirectionFact label="主角" value={direction.protagonist} />
            <DirectionFact label="主要冲突" value={direction.centralConflict} />
            <DirectionFact label="结尾回报" value={direction.endingPromise} />
          </div>
          <div className="flex flex-wrap gap-2">
            {direction.styleKeywords.map((keyword) => (
              <span key={keyword} className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{keyword}</span>
            ))}
          </div>
        </CardContent>
      </Card>
    </button>
  );
}

function DirectionFact(props: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 leading-6">{props.value}</div>
    </div>
  );
}

function ScaleControls(props: {
  shortOnly?: boolean;
  narrativeForm: NarrativeForm;
  targetWordCount: number;
  onFormChange: (value: NarrativeForm) => void;
  onTargetChange: (value: number) => void;
  writingPlatform: WritingPlatform;
  onPlatformChange: (value: WritingPlatform) => void;
}) {
  return (
    <div className="space-y-3 rounded-xl border bg-background p-4">
      <div className="text-xs font-medium text-muted-foreground">作品规模</div>
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          size="sm"
          variant={props.narrativeForm === "short_story" ? "default" : "outline"}
          onClick={() => props.onFormChange("short_story")}
        >
          短篇
        </Button>
        <Button
          type="button"
          size="sm"
          variant={props.narrativeForm === "long_novel" ? "default" : "outline"}
          disabled={props.shortOnly}
          onClick={() => props.onFormChange("long_novel")}
        >
          长篇
        </Button>
      </div>
      <label className="block">
        <span className="text-xs text-muted-foreground">目标字数</span>
        <Input
          className="mt-1"
          type="number"
          min={props.narrativeForm === "short_story" ? 3000 : 30001}
          max={props.narrativeForm === "short_story" ? 30000 : 3000000}
          step={1000}
          value={props.targetWordCount}
          onChange={(event) => props.onTargetChange(Number(event.target.value))}
        />
      </label>
      <div className="block">
        <span className="text-xs text-muted-foreground">目标平台</span>
        <Select
          value={props.writingPlatform}
          onValueChange={(value) => props.onPlatformChange(value as WritingPlatform)}
        >
          <SelectTrigger className="mt-1 h-10 rounded-md">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fanqie_free">番茄免费网文</SelectItem>
            {props.narrativeForm === "long_novel" ? <SelectItem value="qidian_male">起点男频</SelectItem> : null}
            {props.narrativeForm === "long_novel" ? <SelectItem value="jinjiang_female">晋江女频</SelectItem> : null}
            {props.narrativeForm === "short_story" ? <SelectItem value="zhihu_story">知乎短故事</SelectItem> : null}
          </SelectContent>
        </Select>
        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">AI 会按平台调整开篇、推进、回报和语言读感。</p>
      </div>
    </div>
  );
}

function CenteredStatus({ label }: { label: string }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      {label}
    </div>
  );
}
