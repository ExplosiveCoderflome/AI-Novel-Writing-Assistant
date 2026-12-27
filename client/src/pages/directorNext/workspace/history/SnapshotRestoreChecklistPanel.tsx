import { AlertTriangle, CheckCircle2, RefreshCw, Slash } from "lucide-react";
import type {
  SnapshotRestoreChecklistCategory,
  SnapshotRestoreChecklistItem,
  SnapshotRestoreChecklistItemKey,
} from "@ai-novel/shared/types/novelSnapshot";
import { Badge } from "@/components/ui/badge";
import { i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";

const ITEM_LABEL_KEYS = {
  chapter_directory: "historyAndCurve.checklistKeyChapterDirectory",
  chapter_titles: "historyAndCurve.checklistKeyChapterTitles",
  chapter_prose: "historyAndCurve.checklistKeyChapterProse",
  planning: "historyAndCurve.checklistKeyPlanning",
  characters_and_relations: "historyAndCurve.checklistKeyCharacters",
  world: "historyAndCurve.checklistKeyWorld",
  events: "historyAndCurve.checklistKeyEvents",
  resources: "historyAndCurve.checklistKeyResources",
  foreshadowing: "historyAndCurve.checklistKeyForeshadowing",
  preferences: "historyAndCurve.checklistKeyPreferences",
  confirmed_impacts: "historyAndCurve.checklistKeyConfirmedImpacts",
  search_index: "historyAndCurve.checklistKeySearchIndex",
  memory: "historyAndCurve.checklistKeyMemory",
  voice_evidence: "historyAndCurve.checklistKeyVoiceEvidence",
  chapter_receipts: "historyAndCurve.checklistKeyChapterReceipts",
  final_approval: "historyAndCurve.checklistKeyFinalApproval",
} as const satisfies Record<SnapshotRestoreChecklistItemKey, string>;

function CategoryBadge({ category, needsRebuild }: { category: SnapshotRestoreChecklistCategory; needsRebuild: boolean }) {
  if (category === "direct_restore") {
    return (
      <Badge variant="secondary" className="gap-1 text-[11px]">
        <CheckCircle2 className="size-3 text-success" aria-hidden="true" />
        {uiI18n.t("historyAndCurve.checklistCategoryDirect", { ns: "directorNext" })}
      </Badge>
    );
  }
  if (category === "rebuildable") {
    return (
      <Badge variant={needsRebuild ? "outline" : "secondary"} className={`gap-1 text-[11px] ${needsRebuild ? "border-warning/50 text-warning" : ""}`}>
        <RefreshCw className="size-3" aria-hidden="true" />
        {uiI18n.t(
          needsRebuild ? "historyAndCurve.checklistCategoryNeedsRebuild" : "historyAndCurve.checklistCategoryRebuildable",
          { ns: "directorNext" },
        )}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 text-[11px] text-muted-foreground">
      <Slash className="size-3" aria-hidden="true" />
      {uiI18n.t("historyAndCurve.checklistCategoryNoRecord", { ns: "directorNext" })}
    </Badge>
  );
}

export function SnapshotRestoreChecklistPanel({
  items,
  isLegacySnapshot = false,
  compact = false,
}: {
  items: readonly SnapshotRestoreChecklistItem[];
  isLegacySnapshot?: boolean;
  compact?: boolean;
}) {
  useUiTranslation("directorNext");
  if (!items.length) return null;
  const direct = items.filter((item) => item.category === "direct_restore");
  const rebuildable = items.filter((item) => item.category === "rebuildable");
  const noRecord = items.filter((item) => item.category === "no_record");

  const groups = ([
    { id: "direct", titleKey: "historyAndCurve.checklistGroupDirect", rows: direct },
    { id: "rebuild", titleKey: "historyAndCurve.checklistGroupRebuild", rows: rebuildable },
    { id: "missing", titleKey: "historyAndCurve.checklistGroupNoRecord", rows: noRecord },
  ] as const).filter((group) => group.rows.length > 0);

  return (
    <section className="space-y-2.5 rounded-xl bg-muted/20 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground">
          {uiI18n.t("historyAndCurve.checklistTitle", { ns: "directorNext" })}
        </span>
        <span className="tabular-nums text-[11px] text-muted-foreground">
          {uiI18n.t("historyAndCurve.checklistSummaryCounts", {
            ns: "directorNext",
            direct: direct.length,
            rebuild: rebuildable.length,
            missing: noRecord.length,
          })}
        </span>
      </div>

      {isLegacySnapshot ? (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-warning/10 px-2.5 py-2 text-[11px] leading-5 text-warning">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{uiI18n.t("historyAndCurve.legacySnapshotHonestNotice", { ns: "directorNext" })}</span>
        </div>
      ) : null}

      <div className={`grid gap-2.5 ${compact ? "grid-cols-1" : "md:grid-cols-3"}`}>
        {groups.map((group) => (
          <div key={group.id} className="space-y-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">
              {uiI18n.t(group.titleKey, { ns: "directorNext" })}
            </div>
            <ul className="space-y-1">
              {group.rows.map((item) => (
                <li key={item.key} className="rounded-lg bg-background/70 px-2 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-medium text-foreground">
                      {uiI18n.t(ITEM_LABEL_KEYS[item.key], { ns: "directorNext" })}
                    </span>
                    <CategoryBadge category={item.category} needsRebuild={item.needsRebuild} />
                  </div>
                  <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                    {localizeMessage(item.detailUiMessage, item.detail)}
                  </p>
                  {item.legacyCaveat ? (
                    <p className="mt-0.5 text-[11px] leading-4 text-warning">
                      {localizeMessage(item.legacyCaveatUiMessage ?? undefined, item.legacyCaveat)}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
