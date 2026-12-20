import { memo, useMemo, useState } from "react";
import { AlertTriangle, BookOpen, Check, ChevronDown, ChevronRight, Clock, Compass, ExternalLink, FileEdit, Link2, Pause, Play, ShieldCheck, UserPen } from "lucide-react";
import type {
  BookEditOperation,
  BookEditPlan,
  BookEditRecommendedAction,
  BookEditScopeClass,
  BookEditSuggestedAction,
  BookEditWrittenChapterImpact,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { castRoleLabel, genderLabel } from "@/pages/novels/components/characterWorkspace/presentation/labels.ts";
import type { CharacterCastRole, CharacterGender } from "@ai-novel/shared/types/novel";

function formatCharacterFieldPreviewValue(field: string, value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (field === "castRole") return castRoleLabel(trimmed as CharacterCastRole);
  if (field === "gender") return genderLabel(trimmed as CharacterGender);
  return value;
}

function scopeClassLabel(scopeClass: BookEditScopeClass): string {
  switch (scopeClass) {
    case "author_explicit":
      return uiI18n.t("yourRequest", { ns: "interaction" });
    case "ai_provisional":
      return uiI18n.t("aiSuggestion", { ns: "interaction" });
    case "opening_local":
      return uiI18n.t("openingLocal", { ns: "interaction" });
    case "book_boundary":
      return uiI18n.t("bookBoundary", { ns: "interaction" });
  }
}

function recommendedActionLabel(action: BookEditRecommendedAction): string {
  switch (action) {
    case "apply":
      return uiI18n.t("recommendedAction", { ns: "interaction" });
    case "optional":
      return uiI18n.t("optional", { ns: "interaction" });
    case "preserve":
      return uiI18n.t("keepUnchanged", { ns: "interaction" });
    case "review_prose":
      return uiI18n.t("reviewProse", { ns: "interaction" });
  }
}

function operationHeading(op: BookEditOperation): { badge: string; title: string } {
  switch (op.targetType) {
    case "book_goal":
      return {
        badge: uiI18n.t("bookEditBadgeBookGoal", { ns: "directorNext" }),
        title: op.label,
      };
    case "book_roadmap":
      return {
        badge: uiI18n.t("bookEditBadgeBookRoadmap", { ns: "directorNext" }),
        title: uiI18n.t("bookEditRoadmapHeading", { ns: "directorNext" }),
      };
    case "book_contract":
      return {
        badge: uiI18n.t("bookEditBadgeContract", { ns: "directorNext" }),
        title: op.label,
      };
    case "character":
      return {
        badge: uiI18n.t("bookEditBadgeCharacter", { ns: "directorNext" }),
        title: `${op.characterName} · ${op.label}`,
      };
    case "volume":
      return {
        badge: uiI18n.t("bookEditBadgeVolume", { ns: "directorNext" }),
        title: uiI18n.t("bookEditVolumeHeading", { ns: "directorNext", order: op.volumeOrder, label: op.label }),
      };
    case "chapter_plan":
      return {
        badge: uiI18n.t("bookEditBadgeChapterPlan", { ns: "directorNext" }),
        title: uiI18n.t("bookEditChapterPlanHeading", {
          ns: "directorNext",
          order: op.chapterOrder,
          title: op.chapterTitle,
          label: op.label,
        }),
      };
    case "world":
      return {
        badge: uiI18n.t("bookEditBadgeWorld", { ns: "directorNext" }),
        title: `${op.worldName} · ${op.label}`,
      };
    case "world_force":
      return {
        badge: uiI18n.t("bookEditBadgeWorldForce", { ns: "directorNext" }),
        title: op.action === "add"
          ? `${uiI18n.t("bookEditForceAdd", { ns: "directorNext" })} · ${op.name}`
          : `${uiI18n.t("bookEditForceUpdate", { ns: "directorNext" })} · ${op.name}`,
      };
    case "character_create":
      return {
        badge: uiI18n.t("bookEditBadgeCharacterCreate", { ns: "directorNext" }),
        title: `${op.name} · ${op.role}`,
      };
    case "character_relation":
      return {
        badge: uiI18n.t("bookEditBadgeCharacterRelation", { ns: "directorNext" }),
        title: op.action === "add"
          ? `${uiI18n.t("bookEditRelationAdd", { ns: "directorNext" })} · ${op.sourceCharacterName} ↔ ${op.targetCharacterName}`
          : `${uiI18n.t("bookEditRelationUpdate", { ns: "directorNext" })} · ${op.sourceCharacterName} ↔ ${op.targetCharacterName}`,
      };
    case "payoff_ledger":
      return {
        badge: uiI18n.t("bookEditBadgePayoffLedger", { ns: "directorNext" }),
        title: op.action === "add"
          ? `${uiI18n.t("bookEditPayoffAdd", { ns: "directorNext" })} · ${op.title}`
          : `${uiI18n.t("bookEditPayoffUpdate", { ns: "directorNext" })} · ${op.title}`,
      };
    case "resource_ledger":
      return {
        badge: uiI18n.t("bookEditBadgeResourceLedger", { ns: "directorNext" }),
        title: op.action === "add"
          ? `${uiI18n.t("bookEditResourceAdd", { ns: "directorNext" })} · ${op.name}`
          : `${uiI18n.t("bookEditResourceUpdate", { ns: "directorNext" })} · ${op.name}`,
      };
    case "chapter_plan_structure":
      return {
        badge: uiI18n.t("bookEditBadgeChapterStructure", { ns: "directorNext" }),
        title: op.action === "insert"
          ? uiI18n.t("bookEditChapterInsertHeading", { ns: "directorNext", order: op.chapterOrder, title: op.title })
          : uiI18n.t("bookEditChapterRemoveHeading", { ns: "directorNext", order: op.chapterOrder, title: op.title }),
      };
    case "outline_range_replan":
      return {
        badge: uiI18n.t("bookEditBadgeOutlineReplan", { ns: "directorNext" }),
        title: uiI18n.t("bookEditOutlineReplanHeading", {
          ns: "directorNext",
          from: op.fromChapterOrder,
          to: op.toChapterOrder,
          count: op.chapters.length,
        }),
      };
    case "steering_directive":
      return {
        badge: uiI18n.t("bookEditBadgeDirective", { ns: "directorNext" }),
        title: op.action === "add"
          ? `${uiI18n.t("bookEditDirectiveAdd", { ns: "directorNext" })} · ${op.title}`
          : `${uiI18n.t("bookEditDirectiveRemove", { ns: "directorNext" })} · ${op.title}`,
      };
    default: {
      const unknownOp = op as { label?: string; name?: string; title?: string; targetType?: string };
      return {
        badge: unknownOp.targetType || uiI18n.t("bookEditBadgeFallback", { ns: "directorNext" }),
        title: unknownOp.label || unknownOp.name || unknownOp.title || uiI18n.t("bookEditTitleFallback", { ns: "directorNext" }),
      };
    }
  }
}

export const BookEditPlanCard = memo(function BookEditPlanCard({
  turnId,
  plan,
  editBlockedReason,
  replanPlanId,
  restrictToReplan,
  defaultCollapsedWhenApplied = false,
  applying,
  preparingProseReview,
  runningSuggestedAction,
  onApply,
  onInspectChapter,
  onStartProseReview,
  onRunSuggestedAction,
  canUseSuggestedAction,
}: {
  turnId: string;
  plan: BookEditPlan;
  editBlockedReason: string | null;
  replanPlanId?: string;
  restrictToReplan?: boolean;
  defaultCollapsedWhenApplied?: boolean;
  applying: boolean;
  preparingProseReview?: boolean;
  runningSuggestedAction?: boolean;
  onApply: (
    turnId: string,
    operationIds: string[],
    mode: "immediate" | "queue_if_busy",
    allowMissingDependencies?: boolean,
  ) => void;
  onInspectChapter?: (chapterId: string) => void;
  onStartProseReview?: (impacts: BookEditWrittenChapterImpact[]) => void;
  onRunSuggestedAction?: (action: BookEditSuggestedAction) => void;
  canUseSuggestedAction?: (action: BookEditSuggestedAction) => boolean;
}) {
  useUiTranslation(["directorNext", "interaction", "novelCharacterWorkspace"]);
  const appliedSet = useMemo(() => new Set(plan.appliedOperationIds), [plan.appliedOperationIds]);
  const operations = restrictToReplan && replanPlanId
    ? plan.operations.filter(op => op.targetType === "chapter_plan" && op.planId === replanPlanId)
    : plan.operations;
  const recommendedSelectableIds = useMemo(
    () => operations
      .filter(op => !appliedSet.has(op.id) && (!op.recommendedAction || op.recommendedAction === "apply"))
      .map(op => op.id),
    [operations, appliedSet],
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(recommendedSelectableIds),
  );
  const [confirmedGapSignature, setConfirmedGapSignature] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const inspectedSources = plan.inspectedSources ?? [];
  const preservedSummary = plan.preservedSummary ?? [];
  const suggestedActions = (plan.suggestedActions ?? []).filter(action => canUseSuggestedAction?.(action) ?? true);
  const hasOperations = operations.length > 0;
  const hasImpacts = plan.writtenChapterImpacts.length > 0;
  const hasSources = inspectedSources.length > 0;
  const hasPreserved = preservedSummary.length > 0;
  const hasSuggestedActions = suggestedActions.length > 0;
  const selectableOps = operations.filter(op => !appliedSet.has(op.id));
  const canDefaultCollapse = Boolean(
    defaultCollapsedWhenApplied
    && hasOperations
    && selectableOps.length === 0
    && !hasImpacts
    && !hasSuggestedActions,
  );
  const [appliedCardExpanded, setAppliedCardExpanded] = useState(!canDefaultCollapse);
  const isGuidedProsePrimary = hasImpacts && (
    !hasOperations
    || operations.every(op => op.targetType === "steering_directive")
    || selectableOps.length === 0
  );
  const checkedOps = selectableOps.filter(op => selectedIds.has(op.id));
  const opById = useMemo(() => new Map(operations.map(op => [op.id, op])), [operations]);
  const selectionDependencyGaps = useMemo(() => {
    const gaps: Array<{ op: BookEditOperation; missingOps: BookEditOperation[] }> = [];
    for (const op of checkedOps) {
      const missingOps = (op.dependsOn ?? [])
        .filter(depId => !appliedSet.has(depId) && !selectedIds.has(depId))
        .map(depId => opById.get(depId))
        .filter((item): item is BookEditOperation => Boolean(item));
      if (missingOps.length > 0) {
        gaps.push({ op, missingOps });
      }
    }
    return gaps;
  }, [checkedOps, appliedSet, selectedIds, opById]);
  const currentGapSignature = useMemo(() => {
    if (selectionDependencyGaps.length === 0) return "";
    return selectionDependencyGaps
      .map(({ op, missingOps }) => `${op.id}:${missingOps.map(m => m.id).sort().join(",")}`)
      .sort()
      .join("|");
  }, [selectionDependencyGaps]);
  if (!hasOperations && !hasImpacts && !hasSources && !hasSuggestedActions && !hasPreserved) return null;
  const confirmMissingDeps = Boolean(currentGapSignature) && confirmedGapSignature === currentGapSignature;
  const hasBlockedStructuralSelection = Boolean(editBlockedReason) && checkedOps.some(op =>
    op.targetType !== "steering_directive" && (op.targetType !== "chapter_plan" || op.planId !== replanPlanId),
  );

  function replaceSelection(next: Set<string>) {
    setConfirmedGapSignature(null);
    setSelectedIds(next);
  }

  function toggleOp(id: string) {
    setConfirmedGapSignature(null);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function includeMissingDependencies() {
    setConfirmedGapSignature(null);
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const gap of selectionDependencyGaps) {
        for (const dep of gap.missingOps) {
          next.add(dep.id);
        }
      }
      return next;
    });
  }

  if (canDefaultCollapse && !appliedCardExpanded) {
    return (
      <div className="mt-2.5">
        <button
          type="button"
          onClick={() => setAppliedCardExpanded(true)}
          className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/35 px-3.5 py-2 text-left text-xs transition-colors hover:bg-muted/55"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <Check className="size-3" aria-hidden="true" />
              {uiI18n.t("bookEditAppliedPlanCollapsedSummary", { ns: "directorNext", count: operations.length })}
            </span>
            <span className="truncate text-muted-foreground">{plan.summary}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
            {uiI18n.t("bookEditExpandPlanDetails", { ns: "directorNext" })}
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3 space-y-3">
      {canDefaultCollapse ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setAppliedCardExpanded(false)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
          >
            <ChevronDown className="size-3.5" aria-hidden="true" />
            {uiI18n.t("bookEditCollapsePlanDetails", { ns: "directorNext" })}
          </button>
        </div>
      ) : null}
      {hasSources ? (
        <section className="rounded-lg bg-muted/30 px-3.5 py-2 text-xs">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 text-left text-muted-foreground hover:text-foreground"
            onClick={() => setSourcesOpen(prev => !prev)}
          >
            <span className="flex min-w-0 items-center gap-1.5 font-medium">
              {sourcesOpen ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
              <BookOpen className="size-3.5 shrink-0 text-primary/80" aria-hidden="true" />
              <span>{uiI18n.t("bookEditInspectedSourcesHeader", { ns: "directorNext", count: inspectedSources.length })}</span>
            </span>
            <span className="flex flex-wrap items-center justify-end gap-1">
              {inspectedSources.map((src, idx) => (
                <span
                  key={`${src.tool}-${idx}`}
                  title={src.summary}
                  className="rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-foreground/85"
                >
                  {src.label}
                </span>
              ))}
            </span>
          </button>
          {sourcesOpen ? (
            <ul className="mt-2 space-y-1 border-t border-border/40 pt-2 text-[11.5px] leading-5 text-muted-foreground">
              {inspectedSources.map((src, idx) => (
                <li key={`${src.tool}-${idx}`} className="flex items-start gap-2">
                  <span className="shrink-0 font-medium text-foreground">{src.label}</span>
                  <span>{src.summary}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {hasPreserved ? (
        <section className="space-y-2 rounded-lg bg-emerald-500/[0.06] px-4 py-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-emerald-900 dark:text-emerald-200">
            <ShieldCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span>{uiI18n.t("keptInPlan", { ns: "interaction" })}</span>
          </div>
          <ul className="space-y-1.5 text-muted-foreground">
            {preservedSummary.map((entry, idx) => (
              <li key={`${entry.scope}-${idx}`} className="leading-5">
                <span className="font-medium text-foreground">{entry.scope}：</span>
                <span>{entry.items.join(uiI18n.t("separator", { ns: "interaction" }))}</span>
                {entry.basis ? <span className="ml-1 text-[11px] opacity-80">（{entry.basis}）</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {hasOperations ? (
        <section className="space-y-3 rounded-lg bg-muted/35 px-4 py-3.5 text-[13px]">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 pb-2.5">
            <div className="flex min-w-0 items-start gap-2 font-medium leading-5 text-foreground">
              <Compass className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <span>{plan.summary}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {selectableOps.length > 1 ? (
                <>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => replaceSelection(new Set(recommendedSelectableIds))}
                    className="rounded-md px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
                  >
                    {uiI18n.t("chooseRecommended", { ns: "interaction" })}
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => replaceSelection(new Set(selectableOps.map(op => op.id)))}
                    className="rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-background/70 hover:text-foreground"
                  >
                    {uiI18n.t("selectAll", { ns: "interaction" })}
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => replaceSelection(new Set())}
                    className="rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-background/70 hover:text-foreground"
                  >
                    {uiI18n.t("clear", { ns: "interaction" })}
                  </button>
                </>
              ) : null}
              {plan.status === "applied" ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <Check className="size-3 shrink-0" aria-hidden="true" />
                  {uiI18n.t("bookEditPlanApplied", { ns: "directorNext" })}
                </span>
              ) : null}
            </div>
          </div>

          <ul className="divide-y divide-border/45">
            {operations.map(op => {
              const isApplied = appliedSet.has(op.id);
              const isChecked = isApplied || selectedIds.has(op.id);
              const heading = operationHeading(op);
              return (
                <li key={op.id} className="py-3 first:pt-0 last:pb-0">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 accent-primary"
                      disabled={applying || isApplied}
                      checked={isChecked}
                      onChange={() => toggleOp(op.id)}
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          {heading.badge}
                        </span>
                        <span className="font-medium text-foreground">{heading.title}</span>
                        {op.scopeClass ? (
                          <span className="rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {scopeClassLabel(op.scopeClass)}
                          </span>
                        ) : null}
                        {op.recommendedAction && !isApplied ? (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] ${
                              op.recommendedAction === "apply"
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : op.recommendedAction === "preserve"
                                  ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                  : "bg-background/80 text-muted-foreground"
                            }`}
                          >
                            {recommendedActionLabel(op.recommendedAction)}
                          </span>
                        ) : null}
                        {isApplied ? (
                          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            · {uiI18n.t("bookEditOpApplied", { ns: "directorNext" })}
                          </span>
                        ) : null}
                      </div>

                      {op.targetType === "book_goal" ? (
                        <div className="space-y-1.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2 text-foreground">
                            <p className="whitespace-pre-wrap">
                              {op.after || uiI18n.t("bookOverview.bookGoalSource_open", { ns: "directorNext" })}
                            </p>
                            {op.source ? (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                {uiI18n.t(`bookOverview.bookGoalSource_${op.source}`, { ns: "directorNext" })}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      ) : op.targetType === "book_roadmap" ? (
                        <div className="space-y-2 rounded-md bg-background/80 px-3 py-2.5 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-xs text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          {op.bookBounds ? (
                            <p className="text-foreground">
                              <span className="text-muted-foreground">{uiI18n.t("bookEditRoadmapBounds", { ns: "directorNext" })}</span>
                              {op.bookBounds}
                            </p>
                          ) : null}
                          {op.stages && op.stages.length > 0 ? (
                            <div className="space-y-1">
                              <p className="text-xs font-medium text-muted-foreground">
                                {uiI18n.t("bookEditRoadmapStagesHeading", { ns: "directorNext" })}
                              </p>
                              <ol className="space-y-1.5 text-foreground">
                                {op.stages.map((stage, idx) => (
                                  <li key={`${op.id}-stage-${stage.stageId ?? idx}`} className="space-y-0.5">
                                    <p className="font-medium">
                                      {idx + 1}. {stage.name}
                                      {stage.stageScope ? (
                                        <span className="ml-1.5 font-normal text-muted-foreground">
                                          {uiI18n.t("stageScope", { ns: "interaction", scope: stage.stageScope })}
                                        </span>
                                      ) : null}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                      {stage.changeFocus}
                                      {stage.exitEvidence ? ` · ${stage.exitEvidence}` : ""}
                                    </p>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          ) : null}
                        </div>
                      ) : op.targetType === "steering_directive" ? (
                        <p className="whitespace-pre-wrap rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5 text-foreground">
                          {op.content}
                        </p>
                      ) : op.targetType === "world_force" ? (
                        <div className="space-y-1.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          <div className="space-y-0.5 text-foreground">
                            {op.forceType ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldType", { ns: "directorNext" })}</span>{op.forceType}</p> : null}
                            {op.summary ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldSummary", { ns: "directorNext" })}</span>{op.summary}</p> : null}
                            {op.baseOfPower ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldBaseOfPower", { ns: "directorNext" })}</span>{op.baseOfPower}</p> : null}
                            {op.currentObjective ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldCurrentObjective", { ns: "directorNext" })}</span>{op.currentObjective}</p> : null}
                            {op.pressure ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldPressure", { ns: "directorNext" })}</span>{op.pressure}</p> : null}
                            {op.leader ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldLeader", { ns: "directorNext" })}</span>{op.leader}</p> : null}
                            {op.narrativeRole ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldNarrativeRole", { ns: "directorNext" })}</span>{op.narrativeRole}</p> : null}
                          </div>
                        </div>
                      ) : op.targetType === "character_create" ? (
                        <div className="space-y-0.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5 text-foreground">
                          {op.castRole ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldCastRole", { ns: "directorNext" })}</span>{castRoleLabel(op.castRole)}</p> : null}
                          {op.gender ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldGender", { ns: "directorNext" })}</span>{genderLabel(op.gender)}</p> : null}
                          {op.relationToProtagonist ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldRelationToProtagonist", { ns: "directorNext" })}</span>{op.relationToProtagonist}</p> : null}
                          {op.storyFunction ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldStoryFunction", { ns: "directorNext" })}</span>{op.storyFunction}</p> : null}
                          {op.personality ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldPersonality", { ns: "directorNext" })}</span>{op.personality}</p> : null}
                          {op.background ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldBackground", { ns: "directorNext" })}</span>{op.background}</p> : null}
                          {op.outerGoal ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldOuterGoal", { ns: "directorNext" })}</span>{op.outerGoal}</p> : null}
                          {op.currentGoal ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldCurrentGoal", { ns: "directorNext" })}</span>{op.currentGoal}</p> : null}
                          {op.secret ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldSecret", { ns: "directorNext" })}</span>{op.secret}</p> : null}
                          {op.voiceTexture ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldVoiceTexture", { ns: "directorNext" })}</span>{op.voiceTexture}</p> : null}
                        </div>
                      ) : op.targetType === "character_relation" ? (
                        <div className="space-y-1.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          <div className="space-y-0.5 text-foreground">
                            {op.surfaceRelation ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldSurfaceRelation", { ns: "directorNext" })}</span>{op.surfaceRelation}</p> : null}
                            {op.dynamicLabel ? <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldDynamicLabel", { ns: "directorNext" })}</span>{op.dynamicLabel}</p> : null}
                            {op.hiddenTension ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldHiddenTension", { ns: "directorNext" })}</span>{op.hiddenTension}</p> : null}
                            {op.conflictSource ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldConflictSource", { ns: "directorNext" })}</span>{op.conflictSource}</p> : null}
                            {op.secretAsymmetry ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldSecretAsymmetry", { ns: "directorNext" })}</span>{op.secretAsymmetry}</p> : null}
                            {op.nextTurnPoint ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldNextTurnPoint", { ns: "directorNext" })}</span>{op.nextTurnPoint}</p> : null}
                          </div>
                        </div>
                      ) : op.targetType === "payoff_ledger" ? (
                        <div className="space-y-1.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          <div className="space-y-0.5 text-foreground">
                            {op.currentStatus ? (
                              <p>
                                <span className="text-muted-foreground">{uiI18n.t("bookEditFieldStatus", { ns: "directorNext" })}</span>
                                {uiI18n.t(`bookEditPayoffStatus_${op.currentStatus}`, { ns: "directorNext", defaultValue: op.currentStatus })}
                              </p>
                            ) : null}
                            {op.targetStartChapterOrder || op.targetEndChapterOrder ? (
                              <p>
                                <span className="text-muted-foreground">{uiI18n.t("bookEditFieldPayoffWindow", { ns: "directorNext" })}</span>
                                {uiI18n.t("bookEditChapterRangeValue", {
                                  ns: "directorNext",
                                  from: op.targetStartChapterOrder ?? "?",
                                  to: op.targetEndChapterOrder ?? "?",
                                })}
                              </p>
                            ) : null}
                            {op.summary ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldSummary", { ns: "directorNext" })}</span>{op.summary}</p> : null}
                            {op.statusReason ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldStatusReason", { ns: "directorNext" })}</span>{op.statusReason}</p> : null}
                          </div>
                        </div>
                      ) : op.targetType === "resource_ledger" ? (
                        <div className="space-y-1.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          <div className="space-y-0.5 text-foreground">
                            {op.status ? (
                              <p>
                                <span className="text-muted-foreground">{uiI18n.t("bookEditFieldStatus", { ns: "directorNext" })}</span>
                                {uiI18n.t(`bookEditResourceStatus_${op.status}`, { ns: "directorNext", defaultValue: op.status })}
                              </p>
                            ) : null}
                            {op.holderCharacterName ? (
                              <p><span className="text-muted-foreground">{uiI18n.t("bookEditFieldHolder", { ns: "directorNext" })}</span>{op.holderCharacterName}</p>
                            ) : null}
                            {op.summary ? <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{uiI18n.t("bookEditFieldSummary", { ns: "directorNext" })}</span>{op.summary}</p> : null}
                          </div>
                        </div>
                      ) : op.targetType === "chapter_plan_structure" ? (
                        <div className="space-y-1 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {op.action === "remove" ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.title}{op.summary ? ` — ${op.summary}` : ""}
                            </p>
                          ) : (
                            <div className="space-y-0.5 text-foreground">
                              <p className="font-medium">{op.title}</p>
                              {op.summary ? <p className="whitespace-pre-wrap">{op.summary}</p> : null}
                              {op.purpose ? <p className="text-muted-foreground">{op.purpose}</p> : null}
                            </div>
                          )}
                        </div>
                      ) : op.targetType === "outline_range_replan" ? (
                        <div className="space-y-2 rounded-md bg-background/80 px-3 py-2.5 text-[12.5px] leading-5">
                          {op.before ? (
                            <p className="whitespace-pre-wrap text-xs text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.before}
                            </p>
                          ) : null}
                          <ol className="space-y-1.5 text-foreground">
                            {op.chapters.map((draft, idx) => (
                              <li key={`${op.id}-ch-${idx}`} className="space-y-0.5">
                                <p className="font-medium">
                                  {uiI18n.t("bookEditWrittenChapterHeading", {
                                    ns: "directorNext",
                                    order: op.fromChapterOrder + idx,
                                    title: draft.title,
                                  })}
                                </p>
                                <p className="whitespace-pre-wrap text-xs text-muted-foreground">{draft.summary}</p>
                              </li>
                            ))}
                          </ol>
                        </div>
                      ) : (
                        <div className="space-y-1.5 rounded-md bg-background/80 px-3 py-2 text-[12.5px] leading-5">
                          {"before" in op && op.before ? (
                            <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                              {op.targetType === "character" ? formatCharacterFieldPreviewValue(op.field, op.before) : op.before}
                            </p>
                          ) : null}
                          {"after" in op && op.after ? (
                            <p className="whitespace-pre-wrap text-foreground">
                              {op.targetType === "character" ? formatCharacterFieldPreviewValue(op.field, op.after) : op.after}
                            </p>
                          ) : null}
                        </div>
                      )}
                      <p className="text-xs leading-5 text-muted-foreground">{op.reason}</p>
                      {op.impactBasis || (op.preservedItems && op.preservedItems.length > 0) || (op.dependsOn && op.dependsOn.length > 0) ? (
                        <div className="space-y-1 text-[11.5px] leading-5 text-muted-foreground">
                          {op.impactBasis ? (
                            <p>
                              <span className="font-medium text-foreground/80">{uiI18n.t("impactBasis", { ns: "interaction" })}</span>
                              {op.impactBasis}
                            </p>
                          ) : null}
                          {op.preservedItems && op.preservedItems.length > 0 ? (
                            <p>
                              <span className="font-medium text-foreground/80">{uiI18n.t("preserved", { ns: "interaction" })}</span>
                              {op.preservedItems.join(uiI18n.t("separator", { ns: "interaction" }))}
                            </p>
                          ) : null}
                          {op.dependsOn && op.dependsOn.length > 0 ? (
                            <p className="flex flex-wrap items-center gap-1">
                              <Link2 className="size-3 shrink-0" aria-hidden="true" />
                              <span className="font-medium text-foreground/80">{uiI18n.t("depends", { ns: "interaction" })}</span>
                              <span>
                                {op.dependsOn
                                  .map(depId => {
                                    const dep = opById.get(depId);
                                    return dep ? operationHeading(dep).title : depId;
                                  })
                                  .join(uiI18n.t("listSeparator", { ns: "interaction" }))}
                              </span>
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>

          {selectionDependencyGaps.length > 0 ? (
            <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-950 dark:text-amber-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  {uiI18n.t("missingDependencies", { ns: "interaction" })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-[11px]"
                  onClick={includeMissingDependencies}
                >
                  {uiI18n.t("includeUpstream", { ns: "interaction" })}
                </Button>
              </div>
              <ul className="space-y-1 text-[11.5px] leading-5">
                {selectionDependencyGaps.map(({ op, missingOps }) => (
                  <li key={op.id}>
                    {uiI18n.t("dependencyNote", { ns: "interaction", title: operationHeading(op).title, items: missingOps.map(m => operationHeading(m).title).join(uiI18n.t("listSeparator", { ns: "interaction" })) })}
                  </li>
                ))}
              </ul>
              <label className="mt-1.5 flex items-center gap-2 border-t border-amber-500/20 pt-1.5 text-[11.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmMissingDeps}
                  onChange={(event) => setConfirmedGapSignature(event.target.checked ? currentGapSignature : null)}
                  className="rounded border-amber-500/50"
                />
                <span>
                  {uiI18n.t("acknowledge", { ns: "interaction" })}
                </span>
              </label>
            </div>
          ) : null}

          {plan.dependencyWarnings && plan.dependencyWarnings.length > 0 && selectionDependencyGaps.length === 0 ? (
            <div className="space-y-1 rounded-lg bg-background/70 px-3 py-2 text-xs text-muted-foreground">
              {plan.dependencyWarnings.map((warning, idx) => (
                <p key={`${warning.operationId}-${idx}`} className="leading-5">
                  <span className="font-medium text-foreground">
                    {warning.status === "ready_after_partial_apply"
                      ? (uiI18n.t("ready", { ns: "interaction" }))
                      : (uiI18n.t("dependency", { ns: "interaction" }))}
                  </span>
                  {warning.message}
                  {warning.suggestedFix ? ` ${warning.suggestedFix}` : ""}
                </p>
              ))}
            </div>
          ) : null}

          {selectableOps.length > 0 ? (
            <div className="space-y-2 border-t border-border/45 pt-3">
              {hasBlockedStructuralSelection && editBlockedReason ? (
                <p className="text-xs leading-5 text-amber-700 dark:text-amber-300">
                  {editBlockedReason} {uiI18n.t("bookEditBlockedQueueTip", { ns: "directorNext" })}
                </p>
              ) : null}
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    applying
                    || checkedOps.length === 0
                    || (selectionDependencyGaps.length > 0 && !confirmMissingDeps)
                  }
                  onClick={() =>
                    onApply(
                      turnId,
                      checkedOps.map(op => op.id),
                      hasBlockedStructuralSelection ? "queue_if_busy" : "immediate",
                      selectionDependencyGaps.length > 0 && confirmMissingDeps,
                    )
                  }
                >
                  {hasBlockedStructuralSelection ? (
                    <Clock className="mr-1.5 size-3.5 shrink-0" aria-hidden="true" />
                  ) : null}
                  {applying
                    ? uiI18n.t("bookEditApplying", { ns: "directorNext" })
                    : hasBlockedStructuralSelection
                      ? uiI18n.t("bookEditQueueSelected", { ns: "directorNext", count: checkedOps.length })
                      : uiI18n.t("bookEditApplySelected", { ns: "directorNext", count: checkedOps.length })}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {hasImpacts ? (
        <section className="space-y-2.5 rounded-lg border-l-2 border-amber-500/70 bg-amber-500/[0.07] px-4 py-3 text-xs text-amber-950 dark:text-amber-100">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-[13px] font-medium">
                <AlertTriangle className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>
                  {uiI18n.t(
                    isGuidedProsePrimary ? "bookEditWrittenProseRevisionTitle" : "bookEditWrittenImpactTitle",
                    { ns: "directorNext" },
                  )}
                </span>
              </div>
              <p className="leading-5 text-amber-900/75 dark:text-amber-200/80">
                {uiI18n.t(
                  isGuidedProsePrimary ? "bookEditWrittenProseRevisionDesc" : "bookEditWrittenImpactDesc",
                  { ns: "directorNext" },
                )}
              </p>
            </div>
            {onStartProseReview ? (
              <Button
                type="button"
                size="sm"
                variant={isGuidedProsePrimary ? "default" : "outline"}
                disabled={Boolean(preparingProseReview)}
                className={
                  isGuidedProsePrimary
                    ? "h-8 shrink-0 px-3 text-xs"
                    : "h-7 shrink-0 border-amber-500/40 bg-background/80 px-2.5 text-xs text-foreground hover:bg-amber-500/15"
                }
                onClick={() => onStartProseReview(plan.writtenChapterImpacts)}
              >
                <FileEdit className="mr-1.5 size-3 shrink-0" aria-hidden="true" />
                {preparingProseReview
                  ? uiI18n.t("bookEditPreparingProseReview", { ns: "directorNext" })
                  : isGuidedProsePrimary
                    ? uiI18n.t("bookEditStartGuidedRewrite", {
                      ns: "directorNext",
                      count: plan.writtenChapterImpacts.length,
                    })
                    : uiI18n.t("bookEditStartProseReview", { ns: "directorNext" })}
              </Button>
            ) : null}
          </div>
          <ul className="divide-y divide-amber-500/15">
            {plan.writtenChapterImpacts.map(impact => (
              <li key={impact.chapterId} className="flex items-start justify-between gap-3 py-2 first:pt-1 last:pb-0">
                <div className="min-w-0 flex-1 space-y-0.5 leading-5">
                  <p className="font-medium text-foreground">
                    {uiI18n.t("bookEditWrittenChapterHeading", {
                      ns: "directorNext",
                      order: impact.chapterOrder,
                      title: impact.chapterTitle,
                    })}
                  </p>
                  <p className="text-muted-foreground">{impact.reason}</p>
                </div>
                {onInspectChapter ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 px-2.5 text-xs text-foreground hover:bg-amber-500/15"
                    onClick={() => onInspectChapter(impact.chapterId)}
                  >
                    {uiI18n.t("bookEditInspectChapter", { ns: "directorNext" })}
                    <ExternalLink className="ml-1 size-3 shrink-0" aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {hasSuggestedActions && onRunSuggestedAction ? (
        <section className="space-y-2 rounded-lg bg-primary/[0.06] px-4 py-3 text-xs">
          <div className="font-medium text-foreground">
            {uiI18n.t("bookEditSuggestedActionsTitle", { ns: "directorNext" })}
          </div>
          <ul className="space-y-2">
            {suggestedActions.map((action, idx) => {
              const Icon = action.kind === "start_chapter_writing"
                ? Play
                : action.kind === "pause_active_run"
                  ? Pause
                  : UserPen;
              return (
                <li key={`${action.kind}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 flex-1 leading-5 text-muted-foreground">{action.reason}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant={action.kind === "pause_active_run" ? "outline" : "default"}
                    disabled={Boolean(runningSuggestedAction)}
                    className="h-7 shrink-0 px-3 text-xs"
                    onClick={() => onRunSuggestedAction(action)}
                  >
                    <Icon className="mr-1.5 size-3 shrink-0" aria-hidden="true" />
                    {action.label}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
});
