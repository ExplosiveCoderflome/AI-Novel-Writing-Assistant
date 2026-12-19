import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileText,
  Layers,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
} from "lucide-react";
import type {
  ProductionFlowChapterOption,
  ProductionFlowInvocationSummary,
  ProductionFlowNodeState,
} from "@ai-novel/shared/types/director/productionFlow";
import { getCreationFlowTemplate } from "@/api/promptWorkbench";
import { getNovelInvocation } from "@/api/novel/usage";
import { i18n as uiI18n, useTranslation as useUiTranslation, formatNumber } from "@/i18n";
import { Button } from "@/components/ui/button";
import { locateFlowStep, type Step } from "@/pages/promptWorkbench/creationFlow/flowDefinition";
import {
  flowStageText,
  flowStepText,
  flowTemplateTitle,
  presentPromptRole,
} from "@/pages/promptWorkbench/creationFlow/presentation";
import { serializeCreationFlowMessages } from "@/pages/promptWorkbench/creationFlow/templateContent";
import type { Selection, WorkspaceBook } from "../../model";
import { ProductionFlowOutputTab } from "./ProductionFlowOutputTab";

type InspectorTab = "output" | "prompts" | "invocations";

function formatDuration(ms: number | null): string {
  if (ms == null || ms < 0) return "-";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatMessageContent(content: unknown): string {
  if (typeof content === "string") return content;
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return String(content ?? "");
  }
}

function PromptTemplatePreview({
  novelId,
  step,
  templateKey,
  preview,
}: {
  novelId: string;
  step: Step;
  templateKey: string;
  preview: boolean;
}) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const [copyStatus, setCopyStatus] = useState<"idle" | "done" | "failed">("idle");
  const query = useQuery({
    queryKey: ["prompt-workbench", "creation-flow-template", templateKey],
    queryFn: () => getCreationFlowTemplate(templateKey),
    enabled: !preview && Boolean(templateKey),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  if (preview) {
    return (
      <div className="rounded-lg bg-muted/35 px-3.5 py-3 text-xs leading-6 text-muted-foreground">
        {uiI18n.t("productionFlowPreviewPromptHint", { ns: "directorNext", key: templateKey })}
      </div>
    );
  }
  if (query.isPending) {
    return <p className="text-xs text-muted-foreground" role="status">{uiI18n.t("flowLoadingTheCompletePrompt", { ns: "promptWorkbench" })}</p>;
  }
  if (query.isError) {
    return (
      <div className="space-y-2 rounded-lg bg-destructive/5 px-3 py-2.5 text-xs text-destructive" role="alert">
        <p>{uiI18n.t("flowThePromptCouldNotBeLoaded", { ns: "promptWorkbench" })}</p>
        <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
          <RefreshCw className="mr-1 size-3.5" aria-hidden="true" />
          {uiI18n.t("reload", { ns: "promptWorkbench" })}
        </Button>
      </div>
    );
  }

  const { id, version, messages } = query.data;
  const workbenchUrl = `/prompt-workbench?promptId=${encodeURIComponent(id)}&version=${encodeURIComponent(version)}&novelId=${encodeURIComponent(novelId)}`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(serializeCreationFlowMessages(messages));
      setCopyStatus("done");
    } catch {
      setCopyStatus("failed");
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <code className="truncate rounded bg-muted/70 px-1.5 py-0.5 text-[11px] text-foreground/85">{id}</code>
          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">{version}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void handleCopy()}>
            {copyStatus === "done" ? <Check className="mr-1 size-3" aria-hidden="true" /> : <Copy className="mr-1 size-3" aria-hidden="true" />}
            {copyStatus === "done" ? uiI18n.t("flowCopied", { ns: "promptWorkbench" }) : uiI18n.t("flowCopyFullText", { ns: "promptWorkbench" })}
          </Button>
          <Button asChild size="sm" variant="outline" className="h-7 px-2.5 text-xs">
            <Link to={workbenchUrl}>
              {uiI18n.t("productionFlowOpenPromptWorkbench", { ns: "directorNext" })}
              <ArrowUpRight className="ml-1 size-3" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="space-y-2.5">
        {messages.map((message, index) => (
          <section key={`${step.id}:${templateKey}:${index}`} className="rounded-lg bg-muted/30 p-3">
            <header className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <FileText className="size-3" aria-hidden="true" />
                {presentPromptRole(message.role)}
              </span>
              <span className="tabular-nums">{String(index + 1).padStart(2, "0")}</span>
            </header>
            <div className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-5 text-foreground/90">
              {message.content.split(/(〈[^〈〉\r\n]+〉|【[^【】\r\n]+】)/gu).map((part, i) =>
                part.startsWith("〈") && part.endsWith("〉")
                  ? <mark key={i} className="rounded bg-primary/15 px-0.5 text-foreground">{part}</mark>
                  : part.startsWith("【") && part.endsWith("】")
                    ? <strong key={i} className="font-semibold text-foreground">{part}</strong>
                    : part,
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function InvocationPayloadViewer({ novelId, invocationId }: { novelId: string; invocationId: string }) {
  useUiTranslation("directorNext");
  const query = useQuery({
    queryKey: ["director-production-flow-invocation", novelId, invocationId],
    queryFn: () => getNovelInvocation(novelId, invocationId),
    staleTime: 60_000,
    retry: false,
  });

  if (query.isPending) {
    return <p className="py-2 text-xs text-muted-foreground">{uiI18n.t("productionFlowLoadingInvocationDetail", { ns: "directorNext" })}</p>;
  }
  if (query.isError) {
    return <p className="py-2 text-xs text-destructive">{uiI18n.t("productionFlowLoadInvocationFailed", { ns: "directorNext" })}</p>;
  }
  const payload = query.data?.data?.payload;
  if (!payload) {
    return <p className="py-2 text-xs text-muted-foreground">{uiI18n.t("productionFlowNoPayloadSaved", { ns: "directorNext" })}</p>;
  }

  return (
    <div className="mt-2 space-y-2.5 border-t border-border/50 pt-2.5">
      {payload.error ? (
        <p className="rounded bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">{payload.error}</p>
      ) : null}
      {payload.messages.length > 0 ? (
        <details className="space-y-1.5">
          <summary className="cursor-pointer text-xs font-medium text-foreground/85">
            {uiI18n.t("productionFlowActualPromptMessages", { ns: "directorNext", count: payload.messages.length })}
          </summary>
          <div className="space-y-2 pt-1">
            {payload.messages.map((msg, idx) => (
              <div key={idx} className="rounded bg-background/80 p-2">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{msg.role}</p>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-foreground/85">
                  {formatMessageContent(msg.content)}
                </pre>
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {payload.response ? (
        <details open className="space-y-1.5">
          <summary className="cursor-pointer text-xs font-medium text-foreground/85">
            {uiI18n.t("productionFlowActualModelOutput", { ns: "directorNext" })}
          </summary>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-background/80 p-2 font-mono text-[11px] leading-5 text-foreground/85">
            {payload.response}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function InvocationsTab({
  novelId,
  nodeState,
  preview,
}: {
  novelId: string;
  nodeState: ProductionFlowNodeState;
  preview: boolean;
}) {
  useUiTranslation("directorNext");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!nodeState.recentInvocations.length) {
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>{uiI18n.t("productionFlowNoInvocationsYet", { ns: "directorNext" })}</p>
        {!preview ? (
          <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs">
            <Link to={`/novels/${encodeURIComponent(novelId)}/ai-usage`}>
              {uiI18n.t("productionFlowOpenFullUsagePage", { ns: "directorNext" })}
              <ArrowUpRight className="ml-1 size-3" aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="rounded-lg bg-muted/40 px-2.5 py-2">
          <p className="text-[11px] text-muted-foreground">{uiI18n.t("productionFlowMetricCalls", { ns: "directorNext" })}</p>
          <p className="mt-0.5 text-sm font-semibold tabular-nums">{nodeState.invocationCount}</p>
        </div>
        <div className="rounded-lg bg-muted/40 px-2.5 py-2">
          <p className="text-[11px] text-muted-foreground">{uiI18n.t("productionFlowMetricTokens", { ns: "directorNext" })}</p>
          <p className="mt-0.5 text-sm font-semibold tabular-nums">{formatNumber(nodeState.totalTokens)}</p>
        </div>
        <div className="rounded-lg bg-muted/40 px-2.5 py-2">
          <p className="text-[11px] text-muted-foreground">{uiI18n.t("productionFlowMetricDuration", { ns: "directorNext" })}</p>
          <p className="mt-0.5 text-sm font-semibold tabular-nums">{formatDuration(nodeState.totalDurationMs)}</p>
        </div>
      </div>

      <div className="space-y-2">
        {nodeState.recentInvocations.map((item: ProductionFlowInvocationSummary) => {
          const isOpen = expandedId === item.id;
          return (
            <div key={item.id} className="rounded-lg bg-muted/30 px-3 py-2.5 text-xs">
              <button
                type="button"
                disabled={preview || !item.hasPayload}
                onClick={() => setExpandedId(prev => (prev === item.id ? null : item.id))}
                className="flex w-full items-start justify-between gap-2 text-left disabled:cursor-default"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{item.model || item.provider || "-"}</span>
                    {item.promptVersion ? (
                      <span className="rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {item.promptVersion}
                      </span>
                    ) : null}
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      item.status === "failed"
                        ? "bg-destructive/15 text-destructive"
                        : item.status === "partial"
                          ? "bg-warning/15 text-warning"
                          : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                    }`}>
                      {item.status}
                    </span>
                  </div>
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    {formatDuration(item.durationMs)}
                    {item.totalTokens != null ? ` · ${formatNumber(item.totalTokens)} tokens` : ""}
                    {" · "}
                    <time dateTime={item.startedAt}>{new Date(item.startedAt).toLocaleString(uiI18n.resolvedLanguage)}</time>
                  </p>
                </div>
                {!preview && item.hasPayload ? (
                  <span className="mt-0.5 shrink-0 text-muted-foreground">
                    {isOpen ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
                  </span>
                ) : null}
              </button>
              {isOpen && !preview && item.hasPayload ? (
                <InvocationPayloadViewer novelId={novelId} invocationId={item.id} />
              ) : null}
            </div>
          );
        })}
      </div>

      {!preview ? (
        <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs">
          <Link to={`/novels/${encodeURIComponent(novelId)}/ai-usage`}>
            {uiI18n.t("productionFlowOpenFullUsagePage", { ns: "directorNext" })}
            <ArrowUpRight className="ml-1 size-3" aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
    </div>
  );
}

export function ProductionFlowInspector({
  novelId,
  book,
  stepId,
  nodeState,
  selectedChapter,
  preview,
  onSelectAsset,
  onEditChapter,
  onClose,
  expanded = false,
  onToggleExpanded,
}: {
  novelId: string;
  book: WorkspaceBook;
  stepId: string | null;
  nodeState: ProductionFlowNodeState | null;
  selectedChapter: ProductionFlowChapterOption | null;
  preview: boolean;
  onSelectAsset: (selection: Selection) => void;
  onEditChapter?: (chapterId: string) => void;
  onClose?: () => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
}) {
  useUiTranslation("directorNext");
  useUiTranslation("promptWorkbench");
  const [tab, setTab] = useState<InspectorTab>("output");
  const [templateIndex, setTemplateIndex] = useState(0);

  useEffect(() => {
    setTemplateIndex(0);
  }, [stepId]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const located = locateFlowStep(stepId);
  if (!located || !nodeState) {
    return (
      <aside className="flex h-full min-h-[260px] items-center justify-center rounded-xl bg-muted/20 p-6 text-center text-sm text-muted-foreground">
        {uiI18n.t("productionFlowSelectNodeHint", { ns: "directorNext" })}
      </aside>
    );
  }

  const { stage, step } = located;
  const templates = step.templates ?? [];
  const activeTemplate = templates[templateIndex] ?? templates[0];

  const tabs: { id: InspectorTab; label: string; count?: number; Icon: typeof Layers }[] = [
    { id: "output", label: uiI18n.t("productionFlowTabOutput", { ns: "directorNext" }), Icon: Layers },
    { id: "prompts", label: uiI18n.t("productionFlowTabPrompts", { ns: "directorNext" }), count: templates.length || undefined, Icon: FileCode2 },
    { id: "invocations", label: uiI18n.t("productionFlowTabInvocations", { ns: "directorNext" }), count: nodeState.invocationCount || undefined, Icon: Activity },
  ];

  return (
    <aside
      aria-label={uiI18n.t("productionFlowInspectorAria", { ns: "directorNext" })}
      className="flex h-full min-h-0 flex-col bg-background p-4"
    >
      <header className="space-y-2 border-b border-border/50 pb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-primary">{flowStageText(stage)}</span>
          <div className="flex items-center gap-1">
            {nodeState.protectedUserContent ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                {uiI18n.t("productionFlowProtectedBadge", { ns: "directorNext" })}
              </span>
            ) : null}
            {onToggleExpanded ? (
              <button
                type="button"
                onClick={onToggleExpanded}
                aria-label={expanded ? uiI18n.t("collapseDirectorWorkspace", { ns: "directorNext" }) : uiI18n.t("showDirectorWorkspace", { ns: "directorNext" })}
                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {expanded ? <Minimize2 className="size-3.5" aria-hidden="true" /> : <Maximize2 className="size-3.5" aria-hidden="true" />}
              </button>
            ) : null}
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                aria-label={uiI18n.t("cancelButton", { ns: "directorNext" })}
                className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
        <h3 className="text-base font-semibold text-foreground">{flowStepText(step)}</h3>
        {nodeState.statusReason ? (
          <p className="text-xs leading-5 text-muted-foreground">{nodeState.statusReason}</p>
        ) : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 pt-1 text-xs leading-5">
          <dt className="font-medium text-muted-foreground">{uiI18n.t("flowInput", { ns: "promptWorkbench" })}</dt>
          <dd className="text-foreground/85">{flowStepText(step, "input")}</dd>
          <dt className="font-medium text-muted-foreground">{uiI18n.t("flowOutput", { ns: "promptWorkbench" })}</dt>
          <dd className="text-foreground/85">{flowStepText(step, "output")}</dd>
        </dl>
        {nodeState.reviewRoute && !preview ? (
          <div className="pt-1">
            <Button asChild size="sm">
              <Link to={nodeState.reviewRoute}>
                {uiI18n.t("productionFlowOpenReviewGate", { ns: "directorNext" })}
                <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        ) : null}
      </header>

      <div className="mt-3 flex gap-1 rounded-lg bg-muted/50 p-1" role="tablist">
        {tabs.map(item => {
          const active = tab === item.id;
          const Icon = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                active ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
              {item.count ? (
                <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] tabular-nums text-muted-foreground">
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-3.5 min-h-0 flex-1 overflow-y-auto pr-0.5">
        {tab === "output" ? (
          <ProductionFlowOutputTab
            stepId={step.id}
            book={book}
            nodeState={nodeState}
            selectedChapter={selectedChapter}
            onSelectAsset={onSelectAsset}
            onEditChapter={onEditChapter}
          />
        ) : tab === "prompts" ? (
          templates.length > 0 && activeTemplate ? (
            <div className="space-y-3">
              {templates.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {templates.map(([key, title], idx) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={idx === templateIndex}
                      onClick={() => setTemplateIndex(idx)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        idx === templateIndex
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/60 text-foreground/80 hover:bg-muted"
                      }`}
                    >
                      {flowTemplateTitle(step, key, title)}
                    </button>
                  ))}
                </div>
              ) : null}
              <PromptTemplatePreview
                key={activeTemplate[0]}
                novelId={novelId}
                step={step}
                templateKey={activeTemplate[0]}
                preview={preview}
              />
            </div>
          ) : (
            <p className="text-sm leading-6 text-muted-foreground">
              {uiI18n.t("productionFlowNoPromptForStep", { ns: "directorNext" })}
            </p>
          )
        ) : (
          <InvocationsTab novelId={novelId} nodeState={nodeState} preview={preview} />
        )}
      </div>
    </aside>
  );
}
