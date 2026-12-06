import { useMemo, useState } from "react";
import { AlertTriangle, Check, Compass, ExternalLink } from "lucide-react";
import type { BookEditOperation, BookEditPlan } from "@ai-novel/shared/types/director/bookEditAgent";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";

function operationHeading(op: BookEditOperation): { badge: string; title: string } {
  switch (op.targetType) {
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
        title: `V${op.volumeOrder} ${op.volumeTitle} · ${op.label}`,
      };
    case "chapter_plan":
      return {
        badge: uiI18n.t("bookEditBadgeChapterPlan", { ns: "directorNext" }),
        title: `#${op.chapterOrder} ${op.chapterTitle} · ${op.label}`,
      };
    case "steering_directive":
      return {
        badge: uiI18n.t("bookEditBadgeDirective", { ns: "directorNext" }),
        title: op.action === "add"
          ? `${uiI18n.t("bookEditDirectiveAdd", { ns: "directorNext" })}: ${op.title}`
          : `${uiI18n.t("bookEditDirectiveRemove", { ns: "directorNext" })}: ${op.title}`,
      };
  }
}

export function BookEditPlanCard({
  turnId,
  plan,
  editBlockedReason,
  applying,
  onApply,
  onInspectChapter,
}: {
  turnId: string;
  plan: BookEditPlan;
  editBlockedReason: string | null;
  applying: boolean;
  onApply: (turnId: string, operationIds: string[]) => void;
  onInspectChapter?: (chapterId: string) => void;
}) {
  useUiTranslation("directorNext");
  const appliedSet = useMemo(() => new Set(plan.appliedOperationIds), [plan.appliedOperationIds]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(plan.operations.filter(op => !appliedSet.has(op.id)).map(op => op.id)),
  );

  const selectableOps = plan.operations.filter(op => !appliedSet.has(op.id));
  const checkedOps = selectableOps.filter(op => selectedIds.has(op.id));
  const hasBlockedStructuralSelection = Boolean(editBlockedReason)
    && checkedOps.some(op => op.targetType !== "steering_directive");

  function toggleOp(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-muted/40 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <Compass className="size-3.5 text-primary" aria-hidden="true" />
          <span>{plan.summary}</span>
        </div>
        {plan.status === "applied" ? (
          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <Check className="size-3" aria-hidden="true" />
            {uiI18n.t("bookEditPlanApplied", { ns: "directorNext" })}
          </span>
        ) : null}
      </div>

      {plan.operations.length > 0 ? (
        <ul className="divide-y divide-border/50">
          {plan.operations.map(op => {
            const isApplied = appliedSet.has(op.id);
            const isChecked = isApplied || selectedIds.has(op.id);
            const heading = operationHeading(op);
            return (
              <li key={op.id} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-3.5 w-3.5 accent-primary"
                    disabled={applying || isApplied}
                    checked={isChecked}
                    onChange={() => toggleOp(op.id)}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {heading.badge}
                      </span>
                      <span className="font-medium text-foreground">{heading.title}</span>
                      {isApplied ? (
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                          · {uiI18n.t("bookEditOpApplied", { ns: "directorNext" })}
                        </span>
                      ) : null}
                    </div>

                    {op.targetType === "steering_directive" ? (
                      <p className="whitespace-pre-wrap rounded bg-background/60 px-2.5 py-1.5 text-foreground/90">
                        {op.content}
                      </p>
                    ) : (
                      <div className="space-y-1 rounded bg-background/60 px-2.5 py-1.5">
                        {op.before ? (
                          <p className="whitespace-pre-wrap text-muted-foreground line-through decoration-muted-foreground/50">
                            {op.before}
                          </p>
                        ) : null}
                        <p className="whitespace-pre-wrap text-foreground">{op.after}</p>
                      </div>
                    )}
                    <p className="text-muted-foreground">{op.reason}</p>
                  </div>
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}

      {plan.writtenChapterImpacts.length > 0 ? (
        <div className="space-y-1.5 rounded-md bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{uiI18n.t("bookEditWrittenImpactTitle", { ns: "directorNext" })}</span>
          </div>
          <p className="text-[11px] opacity-90">
            {uiI18n.t("bookEditWrittenImpactDesc", { ns: "directorNext" })}
          </p>
          <ul className="space-y-1 pt-1">
            {plan.writtenChapterImpacts.map(impact => (
              <li key={impact.chapterId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1">
                  <strong>#{impact.chapterOrder} {impact.chapterTitle}</strong> — {impact.reason}
                </span>
                {onInspectChapter ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => onInspectChapter(impact.chapterId)}
                  >
                    {uiI18n.t("bookEditInspectChapter", { ns: "directorNext" })}
                    <ExternalLink className="ml-1 size-3" aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {selectableOps.length > 0 ? (
        <div className="space-y-1.5 pt-1">
          {hasBlockedStructuralSelection && editBlockedReason ? (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              {editBlockedReason} {uiI18n.t("bookEditBlockedDirectiveTip", { ns: "directorNext" })}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              disabled={applying || checkedOps.length === 0 || hasBlockedStructuralSelection}
              onClick={() => onApply(turnId, checkedOps.map(op => op.id))}
            >
              {applying
                ? uiI18n.t("bookEditApplying", { ns: "directorNext" })
                : uiI18n.t("bookEditApplySelected", { ns: "directorNext", count: checkedOps.length })}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
